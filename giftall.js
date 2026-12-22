(() => {
  'use strict';

  const LOBBY_PATH = /\/chill\/chatroom\//;
  const MAX_PEOPLE = 100; // per send, one gift each
  const INTERVAL_STEP = 500; // ms added between gifts each time Epal says it is too frequent
  const RETRY_DELAY = 4000; // wait after "too frequent"; doubles each time in a row
  const MAX_TRIES = 4; // attempts per person when it is too frequent
  const STEP_TIMEOUT = 5000; // for a popup to open
  const MAX_MISSES = 3; // attempts per person when a popup does not open or gets closed
  const MAX_INTERRUPTIONS = 30; // the same, when a click of yours closed it
  const RESULT_TIMEOUT = 12000; // for Epal to confirm a gift
  const SCROLL_WAIT = 250; // for more people to load while scrolling

  const SUCCESS_TEXT = /gift success/i;
  const TOO_FAST_TEXT = /too (fast|quick|many|often|frequent)|frequent|slow down|rate limit/i;

  class Stop extends Error {}
  class StepFailed extends Stop {} // before sending, so trying again is safe
  class Interrupted extends StepFailed {}

  let busy = false;
  let stopRequested = false;
  let sending = false; // true while this script presses Epal's Gift button
  let pressing = false; // true while this script sends its own mouse events
  let userClickAt = 0; // last click by the user since the current attempt began
  let toasts = []; // texts of messages Epal showed since the last send click

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => !!el && el.getClientRects().length > 0;

  function checkStop(room) {
    if (stopRequested) throw new Stop('Stopped by you.');
    if (location.pathname !== room) throw new Stop('Stopped: you left the lobby.');
  }

  async function waitFor(find, room, what, timeout = STEP_TIMEOUT) {
    const end = Date.now() + timeout;
    for (;;) {
      checkStop(room);
      const found = find();
      if (found) return found;
      if (userClickAt && Date.now() - userClickAt > 300) throw new Interrupted('Stopped: it was interrupted too often.');
      if (Date.now() > end) throw new StepFailed(`Stopped: ${what}.`);
      await sleep(50);
    }
  }

  // Epal's popups also react to pointer events, so send what a mouse would.
  function press(el) {
    const options = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1 };
    const pointer = { ...options, pointerType: 'mouse', isPrimary: true, pointerId: 1 };
    pressing = true;
    el.dispatchEvent(new PointerEvent('pointerdown', pointer));
    el.dispatchEvent(new MouseEvent('mousedown', options));
    el.dispatchEvent(new PointerEvent('pointerup', pointer));
    el.dispatchEvent(new MouseEvent('mouseup', options));
    el.dispatchEvent(new MouseEvent('click', options));
    pressing = false;
  }

  // --- Reading Epal's page ---

  function getRoster() {
    for (const h of document.querySelectorAll('h2')) {
      const m = h.textContent.trim().match(/^Online \((\d+)\)$/);
      if (m && visible(h) && h.nextElementSibling) {
        return { online: Number(m[1]), scroller: h.nextElementSibling };
      }
    }
    return null;
  }

  function getTabs() {
    const room = [...document.querySelectorAll('[role="tab"][data-value="room"]')].find(visible);
    const list = room?.closest('[role="tablist"]');
    const chat = list && [...list.querySelectorAll('[role="tab"]')].find((t) => t !== room);
    return { list, room, chat };
  }

  async function openRoster(room) {
    // During a run the tab is never switched, so the page stays yours.
    if (!getRoster() && !busy) {
      const { room: tab } = getTabs();
      // A plain click first: a full mouse press can close the gift window.
      tab?.click();
      const end = Date.now() + 1000;
      while (!getRoster() && Date.now() < end) await sleep(50);
      if (!getRoster() && tab) press(tab);
      if (getRoster()) showChat(); // stay in the chat, as far as you can see
    }
    return waitFor(getRoster, room, 'the "Online" list in Room Details was not found');
  }

  // --- Live Chat while Room Details stays open ---
  // The rows that open a profile only exist while Room Details is open. Epal
  // always keeps a second, hidden copy of the chat for small screens, so that
  // one is shown on top of Room Details.

  let chat = null; // { panel, parents } while the copy is shown
  let loading = false; // true while the list of people is being read
  let keepUntil = 0; // keep Room Details open until the gift window is reopened

  function placeChat() {
    const { list } = getTabs();
    const side = list?.closest('[data-voice-room-right-panel]');
    if (!chat || !side) return false;
    const area = side.getBoundingClientRect();
    const top = list.getBoundingClientRect().bottom + 12;
    const values = { left: area.left, top, width: area.width, height: area.bottom - top };
    for (const [name, value] of Object.entries(values)) {
      document.documentElement.style.setProperty(`--epalext-chat-${name}`, `${value}px`);
    }
    document.documentElement.style.setProperty('--epalext-chat-background', getComputedStyle(side).backgroundColor);
    return values.width > 0 && values.height > 0;
  }

  // Returns false when this layout has no usable copy of the chat.
  function showChat() {
    if (chat) return true;
    const panel = document.querySelector('[data-voice-room-chat-panel="mobile"]');
    if (!panel || visible(panel) || !panel.showPopover) return false;
    const parents = [];
    for (let p = panel.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).display === 'none') parents.push(p);
    }
    chat = { panel, parents };
    if (!placeChat()) {
      chat = null;
      return false;
    }
    parents.forEach((p) => p.setAttribute('data-epalext-chat-parent', ''));
    panel.setAttribute('data-epalext-chat', '');
    panel.setAttribute('popover', 'manual'); // puts it on top of everything
    try {
      panel.showPopover();
    } catch {}
    if (!visible(panel)) {
      hideChat();
      return false;
    }
    for (const el of panel.querySelectorAll('*')) {
      if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    }
    return true;
  }

  function hideChat() {
    if (!chat) return;
    const { panel, parents } = chat;
    chat = null;
    try {
      panel.hidePopover();
    } catch {}
    panel.removeAttribute('popover');
    panel.removeAttribute('data-epalext-chat');
    parents.forEach((p) => p.removeAttribute('data-epalext-chat-parent'));
  }

  // Once nothing needs Room Details any more, really open Live Chat.
  function settleChat() {
    if (!chat || busy || loading || getGiftDialog() || Date.now() < keepUntil) return;
    hideChat();
    const tab = getTabs().chat;
    if (tab) press(tab);
  }

  function onTabEvent(e) {
    if (pressing || !(busy || chat)) return;
    const tab = e.target.closest?.('[role="tab"]');
    const tabs = getTabs();
    if (!tab) return;
    if (tab === tabs.room) hideChat();
    if (tab === tabs.chat && getRoster() && showChat()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  // Your own row is not a button, so it is never included.
  const getRows = (scroller) => [...scroller.querySelectorAll('button[aria-haspopup="dialog"]')];

  const userId = (el) => {
    for (const img of el.querySelectorAll('img')) {
      const m = img.src.match(/\/album\/(\d+)\//);
      if (m) return m[1];
    }
    return null;
  };

  function readPerson(row) {
    const name = row.querySelector('p')?.textContent.trim() || '';
    const avatar = row.querySelector('img')?.src || '';
    const id = userId(row);
    return { key: id || `${name}|${avatar}`, id, name, avatar };
  }

  // Visits every row, scrolling so that lists that load in parts are covered.
  async function scanRoster(room, visit, fromTop) {
    const { scroller } = await openRoster(room);
    if (fromTop && scroller.scrollTop > 0) {
      scroller.scrollTop = 0;
      await sleep(SCROLL_WAIT); // let the first rows appear again
    }
    const seen = new Set();
    let idle = 0;
    // At the bottom, give slow connections longer if people are still missing.
    const patience = () => (seen.size < (getRoster()?.online ?? 0) - 1 ? 16 : 4);
    for (let round = 0; idle < patience() && round < 1000; round++) {
      checkStop(room);
      let fresh = false;
      for (const row of getRows(scroller)) {
        const person = readPerson(row);
        if (seen.has(person.key)) continue;
        seen.add(person.key);
        fresh = true;
        if (visit(person, row)) return row;
      }
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      // Start counting again after any progress, so each batch gets the full wait.
      idle = fresh || !atBottom ? 0 : idle + 1;
      if (!atBottom) scroller.scrollTop += Math.max(scroller.clientHeight * 0.8, 40);
      await sleep(SCROLL_WAIT);
    }
    return null;
  }

  async function collectPeople(room) {
    const people = [];
    await scanRoster(room, (person) => { people.push(person); }, true);
    return people;
  }

  async function findRow(room, key) {
    const match = (person) => person.key === key;
    const { scroller } = await openRoster(room);
    return getRows(scroller).find((row) => match(readPerson(row)))
      || await scanRoster(room, match, false)
      || scanRoster(room, match, true);
  }

  const getDialogs = () => [...document.querySelectorAll('[role="dialog"]')].filter(visible);
  const getGiftDialog = () => getDialogs().find((d) => d.querySelector('[data-im-gift-scroll]'));
  const getProfile = (person) => getDialogs().find((d) => !d.querySelector('[data-im-gift-scroll]')
    && d.querySelector('button[aria-label="Gift"]')
    && (person.id ? userId(d) === person.id
      : [...d.querySelectorAll('[title]')].some((t) => t.title === person.name)));

  const getSendButton = (dialog) => [...dialog.querySelectorAll('button:not([aria-label])')]
    .find((b) => b.textContent.trim() === 'Gift');

  // Only Backpack gifts show how many you own ("x36"); the others cost Buffs.
  function readCard(card) {
    const count = [...card.querySelectorAll('span')]
      .map((s) => s.textContent.trim().match(/^x(\d+)$/)).find(Boolean);
    return {
      name: card.getAttribute('aria-label'),
      icon: card.querySelector('img')?.src || '',
      owned: count ? Number(count[1]) : null,
    };
  }

  const getCards = (dialog) => [...dialog.querySelectorAll('[data-im-gift-scroll] button[aria-label]')];
  const isSelected = (card) => !card.classList.contains('border-transparent');

  function getSelectedGift(dialog) {
    const cards = getCards(dialog).filter(isSelected);
    return cards.length === 1 ? readCard(cards[0]) : null;
  }

  // People Epal itself lists in the gift window: those on mic, or one person.
  const getListed = (dialog) => [...dialog.querySelectorAll('button[aria-pressed]')]
    .filter((b) => !b.closest('[data-im-gift-scroll]'));
  const isTicked = (button) => button.getAttribute('aria-pressed') === 'true';

  function readListed(button) {
    const name = button.getAttribute('aria-label') || '';
    const avatar = button.querySelector('img')?.src || '';
    const id = userId(button);
    return { key: id || `${name}|${avatar}`, id, name, avatar };
  }

  // The gift window must be for exactly this one person.
  function isFor(dialog, person) {
    const chosen = getListed(dialog).filter(isTicked);
    if (chosen.length !== 1) return false;
    return person.id ? userId(chosen[0]) === person.id
      : chosen[0].getAttribute('aria-label') === person.name;
  }

  // The quantity picker is right before the Gift button.
  const getQuantity = (dialog) => getSendButton(dialog)?.previousElementSibling?.textContent.trim();

  // --- Sending ---

  async function closePopups(room) {
    const open = () => getGiftDialog() || getDialogs().some((d) => d.querySelector('button[aria-label="Gift"]'));
    if (!open()) return;
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    );
    const end = Date.now() + 1500;
    while (open() && Date.now() < end) {
      checkStop(room);
      await sleep(50);
    }
  }

  // Returns 'sent', 'left' or 'too fast'. Throws Stop for anything else.
  async function giftOne(room, person, giftName, pace) {
    await closePopups(room);
    const row = await findRow(room, person.key);
    if (!row) return 'left';
    row.scrollIntoView({ block: 'nearest' });
    press(row);
    const profile = await waitFor(() => getProfile(person), room, `the profile of ${person.name} did not open`);
    press(profile.querySelector('button[aria-label="Gift"]'));
    await waitFor(() => {
      const d = getGiftDialog();
      return d && isFor(d, person);
    }, room, `the gift window for ${person.name} did not open`);

    const tab = await waitFor(() => getGiftDialog()?.querySelector('[role="tab"][data-value="REWARD"]'), room, 'the Backpack tab was not found');
    if (tab.getAttribute('aria-selected') !== 'true') press(tab);
    const findCard = () => {
      const card = getGiftDialog() && getCards(getGiftDialog()).find((c) => c.getAttribute('aria-label') === giftName);
      return card && readCard(card).owned !== null ? card : null;
    };
    const card = await waitFor(findCard, room, `"${giftName}" is not in your Backpack any more`);
    if (!isSelected(card)) press(card);

    const isReady = () => {
      const d = getGiftDialog();
      const gift = d && isFor(d, person) && getSelectedGift(d);
      const button = d && getSendButton(d);
      return gift && gift.name === giftName && gift.owned >= 1 && getQuantity(d) === '1'
        && button && !button.disabled ? button : null;
    };
    await waitFor(isReady, room, `the gift for ${person.name} could not be prepared`);
    while (Date.now() < pace.nextAt) {
      checkStop(room);
      await sleep(50);
    }
    // Check everything again right before sending.
    const button = await waitFor(isReady, room, `the gift for ${person.name} could not be prepared`);

    toasts = [];
    pace.gap = Date.now() - pace.sentAt;
    pace.sentAt = Date.now();
    pace.nextAt = pace.sentAt + pace.interval;
    sending = true;
    button.click();
    sending = false;

    const end = Date.now() + RESULT_TIMEOUT;
    while (!toasts.length && Date.now() < end) await sleep(50);
    if (toasts.some((t) => SUCCESS_TEXT.test(t))) return 'sent';
    if (toasts.length && toasts.every((t) => TOO_FAST_TEXT.test(t))) return 'too fast';
    throw new Stop(toasts.length
      ? `Stopped at ${person.name}. Epal says: "${toasts[0].slice(0, 120)}".`
      : `Stopped: Epal did not confirm the gift for ${person.name}. Check the chat before gifting them again.`);
  }

  const isTextField = (node) => node instanceof HTMLElement
    && (node.isContentEditable || node.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="button"])'));

  function onUserClick() {
    if (!pressing) userClickAt = Date.now();
  }

  async function giftAll(room, people, giftName, onProgress) {
    // No fixed wait: each gift starts as soon as Epal has confirmed the last one.
    const pace = { interval: 0, nextAt: 0, sentAt: 0, gap: 0 };
    const result = { sent: 0, left: [], message: '', slowed: 0, seconds: 0 };
    const startedAt = Date.now();
    const observer = new MutationObserver((mutations) => {
      for (const { addedNodes } of mutations) {
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          const found = node.matches('[data-sonner-toast]') ? [node] : node.querySelectorAll('[data-sonner-toast]');
          for (const toast of found) toasts.push(toast.textContent.trim());
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('pointerdown', onUserClick, true);
    document.documentElement.toggleAttribute('data-epalext-gifting', true); // hides the popups
    try {
      for (const [i, person] of people.entries()) {
        let misses = 0;
        let interruptions = 0;
        for (let tries = 1; ;) {
          while (!getRoster()) {
            checkStop(room);
            onProgress(i, 'Waiting: go back to Room Details to continue.');
            await sleep(100);
          }
          userClickAt = 0;
          onProgress(i, `Gifting ${person.name} (${i + 1} of ${people.length})`);
          const focused = document.activeElement;
          let outcome;
          try {
            outcome = await giftOne(room, person, giftName, pace);
          } catch (error) {
            // Often a click elsewhere on the page that closed the popup.
            if (error instanceof Interrupted ? ++interruptions < MAX_INTERRUPTIONS
              : error instanceof StepFailed && ++misses < MAX_MISSES) continue;
            throw error;
          }
          if (outcome === 'sent') result.sent++;
          if (outcome === 'left') result.left.push(person.name);
          if (isTextField(focused) && focused !== document.activeElement) {
            focused.focus({ preventScroll: true });
          }
          if (outcome !== 'too fast') break;
          result.slowed++;
          if (tries >= MAX_TRIES) throw new Stop('Stopped: Epal keeps saying it is too frequent. Try again later.');
          pace.interval = Math.max(pace.interval, Math.min(pace.gap, 10000)) + INTERVAL_STEP;
          pace.nextAt = Date.now() + RETRY_DELAY * 2 ** (tries - 1);
          tries++;
          onProgress(i, 'Epal says it is too frequent. Waiting a moment...');
        }
      }
      await closePopups(room);
      result.message = 'All done.';
    } catch (error) {
      result.message = error instanceof Stop ? error.message : `Stopped by an error: ${error.message}`;
    } finally {
      observer.disconnect();
      document.removeEventListener('pointerdown', onUserClick, true);
      userClickAt = 0;
      document.documentElement.removeAttribute('data-epalext-gifting');
      result.seconds = (Date.now() - startedAt) / 1000;
    }
    return result;
  }

  // --- Our own windows ---

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function openWindow(...children) {
    document.getElementById('epalext-giftall')?.remove();
    const dialog = el('dialog', { id: 'epalext-giftall' }, ...children);
    dialog.addEventListener('close', () => dialog.remove());
    // Keep typing and clicks in here away from Epal's shortcuts and popups.
    for (const type of ['keydown', 'pointerdown', 'mousedown', 'click']) {
      dialog.addEventListener(type, (e) => e.stopPropagation());
    }
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function showMessage(text) {
    const close = el('button', { type: 'button', className: 'primary', textContent: 'OK' });
    const dialog = openWindow(el('h3', { textContent: 'Gift everyone' }), el('p', { textContent: text }), el('footer', {}, close));
    close.addEventListener('click', () => dialog.close());
  }

  // Resolves with true when the user really wants to send.
  function confirmSend(gift, people) {
    return new Promise((resolve) => {
      const n = people.length;
      const cancel = el('button', { type: 'button', textContent: 'Cancel' });
      const send = el('button', { type: 'button', className: 'primary', textContent: `Send ${n} gift${n === 1 ? '' : 's'}` });
      const dialog = openWindow(
        el('header', {}, el('img', { src: gift.icon, alt: '' }), el('div', {},
          el('h3', { textContent: `Gift ${gift.name} to ${n} ${n === 1 ? 'person' : 'people'}?` }),
          el('p', { className: 'summary', textContent: `1 each. You have ${gift.owned}.` }))),
        el('p', { className: 'names', textContent: people.map((p) => p.name).join(', ') }),
        el('footer', {}, cancel, send),
      );
      let answer = false;
      cancel.addEventListener('click', () => dialog.close());
      send.addEventListener('click', () => { answer = true; dialog.close(); });
      dialog.addEventListener('close', () => resolve(answer));
    });
  }

  // A small box in the corner, so Epal's own popups stay usable by the script.
  function openProgress(total) {
    document.getElementById('epalext-giftall-progress')?.remove();
    const text = el('p');
    const bar = el('progress', { max: total, value: 0 });
    const button = el('button', { type: 'button', textContent: 'Stop' });
    const box = el('div', { id: 'epalext-giftall-progress' }, text, bar, button);
    box.setAttribute('role', 'status');
    button.addEventListener('click', () => {
      if (!busy) return box.remove();
      stopRequested = true;
      button.disabled = true;
      text.textContent = 'Stopping...';
    });
    document.body.append(box);
    return {
      update(done, message) {
        bar.value = done;
        if (!stopRequested) text.textContent = message;
      },
      finish(result) {
        bar.value = result.sent + result.left.length;
        text.textContent = [
          result.message,
          `${result.sent} of ${total} gifts sent.`,
          result.sent > 1 ? `Took ${Math.round(result.seconds)}s, ${(result.seconds / result.sent).toFixed(1)}s per gift.` : '',
          result.slowed ? `Epal said "too frequent" ${result.slowed} time${result.slowed === 1 ? '' : 's'}.` : '',
          result.left.length ? `Skipped, no longer here: ${result.left.join(', ')}.` : '',
        ].filter(Boolean).join(' ');
        button.disabled = false;
        button.textContent = 'Close';
      },
    };
  }

  // --- The lobby part of Epal's gift window ---

  const getBox = (dialog) => dialog.querySelector('.epalext-lobby');
  const getAvatars = (box) => [...box.querySelectorAll('.epalext-person')];
  const isChosen = (avatar) => avatar.getAttribute('aria-checked') === 'true';
  const peopleOf = new WeakMap(); // avatar button -> person

  function updateBox(box) {
    const avatars = getAvatars(box);
    const n = avatars.filter(isChosen).length;
    const all = box.querySelector('.epalext-lobby-all');
    all.setAttribute('aria-checked', String(avatars.length > 0));
    box.querySelector('.epalext-lobby-count').textContent = avatars.length ? `${n} of ${avatars.length} added` : '';
  }

  function makeAvatar(box, person) {
    const avatar = el('button', { type: 'button', className: 'epalext-person' }, el('img', { src: person.avatar, alt: '' }));
    avatar.setAttribute('role', 'checkbox');
    avatar.setAttribute('aria-label', person.name);
    avatar.title = person.name;
    avatar.addEventListener('click', () => {
      avatar.setAttribute('aria-checked', String(!isChosen(avatar)));
      updateBox(box);
    });
    peopleOf.set(avatar, person);
    return avatar;
  }

  async function toggleLobby(dialog, box) {
    const list = box.querySelector('.epalext-lobby-list');
    const count = box.querySelector('.epalext-lobby-count');
    if (busy || loading) return;
    if (list.children.length) {
      list.replaceChildren();
      return updateBox(box);
    }
    box.setAttribute('data-loading', '');
    loading = true;
    count.textContent = 'Loading...';
    stopRequested = false;
    const room = location.pathname;
    try {
      const { online } = await openRoster(room);
      const people = await collectPeople(room);
      if (!dialog.isConnected) {
        keepUntil = Date.now() + 60000;
        showMessage('Room Details had to be opened first. Open the gift window again and tick "All in lobby".');
        return;
      }
      const listed = getListed(dialog);
      const keys = new Set(listed.map((b) => readListed(b).key));
      let free = MAX_PEOPLE - listed.filter(isTicked).length;
      const avatars = people.filter((p) => !keys.has(p.key)).map((person) => {
        const avatar = makeAvatar(box, person);
        avatar.setAttribute('aria-checked', String(free-- > 0));
        return avatar;
      });
      list.replaceChildren(...avatars);
      updateBox(box);
      const missing = online - 1 - people.length;
      if (!avatars.length) count.textContent = 'Nobody else here';
      else if (missing > 0) count.textContent += `, ${missing} could not be listed`;
    } catch (error) {
      count.textContent = '';
      showMessage(error.message);
    } finally {
      box.removeAttribute('data-loading');
      loading = false;
    }
  }

  function addBox() {
    if (busy || !LOBBY_PATH.test(location.pathname)) return;
    const dialog = getGiftDialog();
    if (!dialog || getBox(dialog)) return;
    const listed = getListed(dialog)[0]?.parentElement;
    if (!listed) return;
    const all = el('button', { type: 'button', className: 'epalext-lobby-all' }, el('span', { className: 'box' }), 'All in lobby');
    all.setAttribute('role', 'checkbox');
    const box = el('div', { className: 'epalext-lobby' },
      el('div', { className: 'epalext-lobby-head' }, el('span', { className: 'epalext-lobby-count' }), all),
      el('div', { className: 'epalext-lobby-list' }));
    all.addEventListener('click', () => toggleLobby(dialog, box));
    updateBox(box);
    (listed.closest('.min-h-12') || listed).after(box);
  }

  // Epal's own Gift button sends to the lobby once people from it are added.
  function onGiftClick(e) {
    if (sending) return;
    const dialog = getGiftDialog();
    const box = dialog && getBox(dialog);
    const button = e.target.closest?.('button');
    if (!box || !button || button !== getSendButton(dialog)) return;
    const added = getAvatars(box).filter(isChosen).map((a) => peopleOf.get(a));
    if (!added.length && !box.hasAttribute('data-loading')) return; // a normal gift
    e.preventDefault();
    e.stopPropagation();
    if (!added.length || busy) return;
    start(dialog, [...getListed(dialog).filter(isTicked).map(readListed), ...added]);
  }

  async function start(dialog, people) {
    const gift = getSelectedGift(dialog);
    if (!gift) return showMessage('Pick a gift first.');
    if (gift.owned === null) return showMessage('Only gifts from your Backpack can be sent to the lobby, so no Buffs are spent.');
    if (getQuantity(dialog) !== '1') return showMessage('The lobby gets one gift each. Set the quantity to 1.');
    if (people.length > MAX_PEOPLE) return showMessage(`The limit is ${MAX_PEOPLE} people at once. You picked ${people.length}.`);
    if (people.length > gift.owned) return showMessage(`You only have ${gift.owned} of ${gift.name}, but picked ${people.length} people.`);

    busy = true;
    stopRequested = false;
    const room = location.pathname;
    try {
      if (!await confirmSend(gift, people)) return;
      const progress = openProgress(people.length);
      const result = await giftAll(room, people, gift.name, progress.update);
      busy = false;
      progress.finish(result);
    } catch (error) {
      showMessage(error.message);
    } finally {
      busy = false;
      keepUntil = 0;
      settleChat();
    }
  }

  // Version 0.8.0 and older saved who was gifted.
  try {
    chrome.storage.local.remove('giftedRecently');
  } catch {}

  document.addEventListener('click', onGiftClick, true);
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    document.addEventListener(type, onTabEvent, true);
  }
  window.addEventListener('resize', placeChat);
  new MutationObserver(() => {
    addBox();
    settleChat();
  }).observe(document.body, { childList: true, subtree: true });
  addBox();
})();
