(() => {
  'use strict';

  const LOBBY_PATH = /\/chill\/chatroom\//;
  const MAX_PEOPLE = 100; // per send, one gift each
  const INTERVAL_STEP = 250; // ms added between gifts each time Epal says it is too frequent
  const RETRY_DELAY = 1000; // wait after "too frequent"; doubles each time in a row
  const MAX_TRIES = 6; // attempts per person when it is too frequent
  const STEP_TIMEOUT = 5000; // for a popup to open
  const MAX_MISSES = 3; // attempts per person when a popup does not open or gets closed
  const PRELOAD_GROUP = 10;
  const PRELOAD_MIN = 3; // people; not worth it for fewer
  const MAX_FLYING = 3; // gifts sent but not answered yet
  const REFUSED_WAIT = 2000;
  const CONFIRM_TIMEOUT = 5000;
  const ALBUM = /\/album\/(\d+)\//; // the user id in an avatar's address
  const AHEAD_TIMEOUT = 2500;
  const MAX_FAILS = 3; // people in a row that could not be gifted before stopping
  const MAX_INTERRUPTIONS = 30; // the same, when a click of yours closed it
  const RESULT_TIMEOUT = 12000; // for Epal to confirm a gift
  const SCROLL_WAIT = 250; // for more people to load while scrolling

  const EDGE = 12; // px kept free around the gift window
  const TRACKER_ID = 'epalext-giftall-tracker';

  const SUCCESS_TEXT = /gift success/i;
  const LEFT_TEXT = /already left the room/i;
  const TOO_FAST_TEXT = /too (fast|quick|many|often|frequent)|frequent|slow down|rate limit/i;

  let answer = 0; // status of Epal's last gift request
  let clickedAt = 0;
  let preloadHelps = true; // false once Epal turned out not to remember profiles
  let profileAnswers = 0; // how many profiles Epal has loaded

  class Stop extends Error {}
  class StepFailed extends Stop {} // before sending, so trying again is safe
  class Interrupted extends StepFailed {}
  class Rejected extends Error {} // Epal answered with an error message
  class Unclear extends Stop {} // sent, but Epal never confirmed it

  let busy = false;
  let stopRequested = false;
  let sending = false; // true while this script presses Epal's Gift button
  let pressing = false; // true while this script sends its own mouse events
  let userClickAt = 0; // last click by the user since the current attempt began
  let toasts = []; // texts of messages Epal showed since the last send click

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Resolves as soon as the page changes, or after `ms` at the latest.
  function pageChange(ms = 50) {
    return new Promise((resolve) => {
      const done = () => {
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      };
      const observer = new MutationObserver(done);
      const timer = setTimeout(done, ms);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'disabled', 'aria-selected', 'aria-pressed', 'data-open', 'hidden'],
      });
    });
  }

  const visible = (el) => !!el && el.getClientRects().length > 0;

  const isOn = () => globalThis.epalextFeatures.isOn('giftLobby');
  const inLobby = () => LOBBY_PATH.test(location.pathname);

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
      if (userClickAt && Date.now() - userClickAt > 300) throw new Interrupted('Interrupted too often.');
      if (Date.now() > end) throw new StepFailed(`${what}.`);
      await pageChange();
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

  // Opens Room Details without showing it: the chat stays in view.
  async function openRoster(room) {
    if (!getRoster()) {
      const covered = showChat();
      const { room: tab } = getTabs();
      if (!busy) {
        // A plain click first: a full mouse press can close the gift window.
        pressing = true; // not a click of yours
        tab?.click();
        pressing = false;
        const end = Date.now() + 1000;
        while (!getRoster() && Date.now() < end) await sleep(50);
      }
      if (!getRoster() && tab) press(tab);
      try {
        await waitFor(getRoster, room, 'The "Online" list in Room Details was not found');
      } catch (error) {
        if (covered) hideChat();
        throw error;
      }
    }
    learnSelf();
    return getRoster() ?? waitFor(getRoster, room, 'The "Online" list in Room Details was not found');
  }

  // --- Live Chat while Room Details stays open ---
  // The rows that open a profile only exist while Room Details is open. Epal
  // always keeps a second, hidden copy of the chat for small screens, so that
  // one is shown on top of Room Details.

  let chat = null; // { panel, parents } while the copy is shown
  let loading = false; // true while the list of people is being read
  let lastButton = null; // what you clicked last
  let opener = null; // the button that opened the gift window
  let addWhenOpened = ''; // the lobby to add once the gift window is open again
  let keepUntil = 0; // keep Room Details open until the gift window is reopened

  let tabsCopy = null; // looks like the tabs did with Live Chat selected

  // While Room Details is open underneath, the tabs should still say Live Chat.
  function rememberTabs() {
    const { list, chat: tab } = getTabs();
    if (chat || tab?.getAttribute('aria-selected') !== 'true') return;
    tabsCopy = list.cloneNode(true);
    for (const node of [tabsCopy, ...tabsCopy.querySelectorAll('*')]) {
      for (const name of ['id', 'role', 'data-value', 'aria-controls', 'tabindex']) node.removeAttribute(name);
    }
    tabsCopy.classList.add('epalext-tabs-copy');
    tabsCopy.setAttribute('aria-hidden', 'true');
    const { color, font } = getComputedStyle(list);
    Object.assign(tabsCopy.style, { color, font });
  }

  const FIELD = 'textarea, input:not([type]), input[type="text"]';

  // Takes a half-written message along to the other copy of the chat.
  function moveDraft(from, to) {
    if (!from?.value || !to || to.value) return;
    const { value } = from;
    const set = (field, text) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set(to, value);
  }

  function placeChat() {
    const { list } = getTabs();
    const side = list?.closest('[data-voice-room-right-panel]');
    if (!chat || !side) return false;
    const area = side.getBoundingClientRect();
    const tracker = document.getElementById(TRACKER_ID);
    const top = Math.max(list.getBoundingClientRect().bottom, tracker?.getBoundingClientRect().bottom ?? 0) + 10;
    const values = { left: area.left, top, width: area.width, height: area.bottom - top };
    for (const [name, value] of Object.entries(values)) {
      document.documentElement.style.setProperty(`--epalext-chat-${name}`, `${value}px`);
    }
    if (tabsCopy?.isConnected) {
      const r = list.getBoundingClientRect();
      Object.assign(tabsCopy.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
    return values.width > 0 && values.height > 0;
  }

  const canCover = () => {
    const panel = document.querySelector('[data-voice-room-chat-panel="mobile"]');
    return !!panel && !!panel.showPopover && (!!chat || !visible(panel));
  };

  // Returns false when this layout has no usable copy of the chat.
  function showChat() {
    if (chat) return true;
    const panel = document.querySelector('[data-voice-room-chat-panel="mobile"]');
    if (!panel || visible(panel) || !panel.showPopover) return false;
    const parents = [];
    for (let p = panel.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).display === 'none') parents.push(p);
    }
    rememberTabs();
    const side = getTabs().list?.closest('[data-voice-room-right-panel]');
    const field = getRoster() ? null : side?.querySelector(FIELD);
    const typing = !!field && field === document.activeElement;
    chat = { panel, parents, side };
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
    side.setAttribute('data-epalext-covered', tabsCopy ? 'tabs' : '');
    raisePopups();
    if (tabsCopy) document.body.append(tabsCopy);
    placeChat();
    const copy = panel.querySelector(FIELD);
    moveDraft(field, copy);
    if (typing) copy?.focus({ preventScroll: true });
    for (const el of panel.querySelectorAll('*')) {
      if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    }
    return true;
  }

  // The chat is on top of everything, so Epal's popups (gift window, profiles,
  // pickers) have to be put on top of the chat again.
  function raisePopups() {
    if (!chat) return;
    for (const portal of document.querySelectorAll('[data-base-ui-portal]:not([popover])')) {
      if (!portal.childElementCount || getComputedStyle(portal).visibility === 'hidden') continue;
      portal.setAttribute('data-epalext-raised', '');
      portal.setAttribute('popover', 'manual');
      try {
        portal.showPopover();
      } catch {
        lowerPopup(portal);
      }
    }
  }

  function lowerPopup(portal) {
    portal.removeAttribute('popover');
    portal.removeAttribute('data-epalext-raised');
  }

  function hideChat() {
    if (!chat) return;
    const { panel, parents, side } = chat;
    chat = null;
    side.removeAttribute('data-epalext-covered');
    document.querySelectorAll('[data-epalext-raised]').forEach(lowerPopup);
    tabsCopy?.remove();
    try {
      panel.hidePopover();
    } catch {}
    panel.removeAttribute('popover');
    panel.removeAttribute('data-epalext-chat');
    parents.forEach((p) => p.removeAttribute('data-epalext-chat-parent'));
  }

  // Once nothing needs Room Details any more, really open Live Chat.
  function settleChat() {
    if (chat && !chat.panel.isConnected) return hideChat(); // left the lobby
    if (!chat || busy || loading || getGiftDialog() || Date.now() < keepUntil) return;
    // Not in the middle of a message.
    const field = chat.panel.querySelector(FIELD);
    if (field && (field === document.activeElement || field.value)) return;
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
      const m = img.src.match(ALBUM);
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
      // Go on as soon as someone new is listed.
      const end = Date.now() + SCROLL_WAIT;
      while (Date.now() < end && !getRows(scroller).some((r) => !seen.has(readPerson(r).key))) {
        await pageChange(end - Date.now());
      }
    }
    return null;
  }

  // Your own row is the only one that is not a button. Known by the id in the
  // avatar's address, or by name for people without one.
  let self = null;
  let selfRead = false;
  function learnSelf() {
    const roster = getRoster();
    if (!roster) return;
    const images = [...roster.scroller.querySelectorAll('img')].filter((img) => !img.closest('button'));
    const ids = new Set(images.map((img) => img.src.match(ALBUM)?.[1]).filter(Boolean));
    const names = [...roster.scroller.querySelectorAll('p')].filter((p) => !p.closest('button'));
    const found = ids.size === 1 ? { id: [...ids][0] }
      : !ids.size && names.length === 1 ? { name: names[0].textContent.trim() } : null;
    if (!found) return;
    selfRead = true;
    if (found.id === self?.id && found.name === self?.name) return;
    self = found;
    try {
      chrome.storage.local.set({ self });
    } catch {}
  }

  // The address Epal itself loads the list from; it holds more than the room.
  let membersUrl = '';
  const roomId = (room) => room.split('/').filter(Boolean).pop();
  const knowsMembers = (room) => membersUrl.includes(`/voice/${roomId(room)}/members`);
  // Only from E-PAL: a picture from elsewhere could have such an address too.
  const isEpal = ({ origin, protocol, hostname }) => origin === location.origin || (protocol === 'https:' && hostname.endsWith('.epal.gg'));
  new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      if (/\/voice\/[^/]+\/members(\?|$)/.test(name) && isEpal(new URL(name))) membersUrl = name;
    }
  }).observe({ type: 'resource', buffered: true });

  // The list Epal itself loads for Room Details. Returns { problem } when it
  // cannot be used, so the list on the page is read instead.
  async function fetchPeople(room) {
    if (!self) return { problem: 'your own row was not seen yet' };
    if (!knowsMembers(room)) return { problem: 'the member list was not loaded yet' };
    try {
      const get = globalThis.content?.fetch ?? fetch; // `content` is Firefox
      const response = await get(membersUrl, { credentials: 'same-origin', signal: AbortSignal.timeout(4000) });
      if (!response.ok) return { problem: `member list: ${response.status}` };
      const { data } = JSON.parse(await response.text());
      const all = data.members.map((m) => {
        const avatar = String(m.avatar || '');
        const id = avatar.match(ALBUM)?.[1] ?? null;
        const name = String(m.nickname || '').trim();
        return { key: id || `${name}|${avatar}`, id, name, avatar };
      });
      if (all.length < data.total) return { problem: `member list: ${all.length} of ${data.total}` };
      const isSelf = (p) => (self.id ? p.id === self.id : !p.id && p.name === self.name);
      // People who cannot be told apart are left out, and counted as missing.
      const people = all.filter((p) => !isSelf(p)
        && (p.id || (p.name && all.filter((q) => !q.id && q.name === p.name).length === 1)));
      return { online: all.length, people };
    } catch (error) {
      return { problem: `member list: ${error.name}` };
    }
  }

  // Right after entering a lobby, Room Details is opened once behind the chat,
  // so that ticking "All in lobby" later needs nothing from it.
  let preparedFor = '';
  let readySince = 0;
  async function prepare() {
    const room = location.pathname;
    if (!isOn() || !inLobby() || preparedFor === room || busy || loading) return;
    if (getRoster()) learnSelf();
    if (self && knowsMembers(room)) {
      preparedFor = room;
      return;
    }
    if (!getTabs().room || !canCover() || getDialogs().length || isTextField(document.activeElement)) {
      readySince = 0;
      return;
    }
    readySince ||= Date.now();
    if (Date.now() - readySince < 1500) return; // let the page settle
    preparedFor = room;
    if (getRoster()) return;
    loading = true;
    stopRequested = false;
    try {
      await openRoster(room);
      const end = Date.now() + 3000;
      while (!(self && knowsMembers(room)) && Date.now() < end) {
        checkStop(room);
        learnSelf();
        await sleep(50);
      }
    } catch {} finally {
      loading = false;
      settleChat();
    }
  }

  async function collectPeople(room) {
    const people = [];
    await scanRoster(room, (person) => { people.push(person); }, true);
    return people;
  }

  async function findRow(room, { key, id, name }) {
    const match = (person) => person.key === key || (!id && !person.id && person.name === name);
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

  const hasPopup = () => getGiftDialog() || getDialogs().some((d) => d.querySelector('button[aria-label="Gift"]'));

  function pressEscape() {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    );
  }

  async function closePopups(room) {
    checkStop(room); // never close anything outside the lobby
    if (!hasPopup()) return;
    pressEscape();
    const end = Date.now() + 1500;
    while (hasPopup() && Date.now() < end) {
      checkStop(room);
      await pageChange();
    }
  }

  // Returns 'sent', 'left' or 'too fast'. Throws Stop for anything else.
  // Opens the next profile while Epal is still confirming the current gift.
  // Only a head start: when it fails, the profile is opened again as usual.
  async function openAhead(room, next, pace) {
    try {
      await closePopups(room);
      const roster = getRoster();
      const row = roster && getRows(roster.scroller).find((r) => readPerson(r).key === next.key);
      if (!row || stopRequested) return;
      row.scrollIntoView({ block: 'nearest' });
      press(row);
      pace.opened = next.key;
      pace.loading = () => getProfile(next);
    } catch {}
  }

  // Has Epal load everyone's profile before the first gift. Only useful when it
  // remembers them, which the first group shows. Returns what to report.
  async function preload(room, people) {
    if (people.length < PRELOAD_MIN || !preloadHelps) return '';
    const startAt = Date.now();
    for (let i = 0; i < people.length; i += PRELOAD_GROUP) {
      const group = people.slice(i, i + PRELOAD_GROUP);
      const before = profileAnswers;
      let asked = 0;
      let first = null;
      for (const person of group) {
        const row = await findRow(room, person);
        if (!row) continue;
        first ??= person;
        asked++;
        row.scrollIntoView({ block: 'nearest' });
        press(row);
        await sleep(40);
      }
      let answers = before;
      let quietSince = Date.now();
      while (answers < before + asked && Date.now() - quietSince < 1200) {
        checkStop(room);
        await sleep(20);
        if (profileAnswers === answers) continue;
        answers = profileAnswers;
        quietSince = Date.now();
      }
      await closePopups(room);
      if (answers === before) return ''; // nothing to load, or not visible here
      if (i > 0 || !first) continue;
      const row = await findRow(room, first);
      if (row) press(row);
      const quick = Date.now() + 600; // some time to draw it
      while (!getProfile(first) && Date.now() < quick) await pageChange();
      const remembered = !!getProfile(first);
      await closePopups(room);
      preloadHelps = remembered;
      if (!remembered) return 'Preloading profiles did not help, so it was skipped.';
    }
    return `Preloaded the profiles in ${((Date.now() - startAt) / 1000).toFixed(1)}s.`;
  }

  async function giftOne(room, entry, next, giftName, pace) {
    const { person } = entry;
    const startAt = Date.now();
    const ahead = pace.opened === person.key;
    pace.opened = null;
    if (pace.skip) {
      // No need to see it close: the next window is checked for this person.
      checkStop(room);
      if (hasPopup()) pressEscape();
    } else if (!ahead) {
      await closePopups(room);
    }
    const row = await findRow(room, person);
    if (!row) return 'left';
    const findProfile = () => getProfile(person);
    let profile = null;
    if (ahead) {
      try {
        profile = await waitFor(findProfile, room, 'Their profile did not open', AHEAD_TIMEOUT);
      } catch (error) {
        if (!(error instanceof StepFailed)) throw error;
        if (!(error instanceof Interrupted)) pace.overlap = false; // no use on this page
        await closePopups(room);
      }
    }
    if (!profile) {
      row.scrollIntoView({ block: 'nearest' });
      press(row);
      pace.loading = findProfile;
      profile = await waitFor(findProfile, room, 'Their profile did not open');
    }
    const profileAt = Date.now();
    press(profile.querySelector('button[aria-label="Gift"]'));
    pace.loading = getGiftDialog;
    let opened = false;
    // Epal may close the window when it gets round to confirming the last gift.
    const checkOpen = () => {
      if (getGiftDialog()) opened = true;
      else if (opened && pace.early) {
        throw userClickAt ? new Interrupted('Interrupted too often.') : new StepFailed('Their gift window closed.');
      }
    };
    await waitFor(() => {
      const d = getGiftDialog();
      return d && isFor(d, person);
    }, room, 'Their gift window did not open');
    pace.loading = null;

    const tab = await waitFor(() => getGiftDialog()?.querySelector('[role="tab"][data-value="REWARD"]'), room, 'The Backpack tab was not found');
    if (tab.getAttribute('aria-selected') !== 'true') press(tab);
    const findCard = () => {
      checkOpen();
      const card = getGiftDialog() && getCards(getGiftDialog()).find((c) => c.getAttribute('aria-label') === giftName);
      return card && readCard(card).owned !== null ? card : null;
    };
    const card = await waitFor(findCard, room, `"${giftName}" is not in your Backpack any more`);
    if (!isSelected(card)) press(card);

    const isReady = () => {
      checkOpen();
      const d = getGiftDialog();
      const gift = d && isFor(d, person) && getSelectedGift(d);
      const button = d && getSendButton(d);
      return gift && gift.name === giftName && gift.owned >= 1 && getQuantity(d) === '1'
        && button && !button.disabled && !button.classList.contains('pointer-events-none') ? button : null;
    };
    await waitFor(isReady, room, 'The gift could not be prepared');
    const readyAt = Date.now();
    while (Date.now() < pace.nextAt) {
      checkStop(room);
      await sleep(50);
    }
    // Check everything again right before sending.
    const button = await waitFor(isReady, room, 'The gift could not be prepared');

    toasts = [];
    answer = 0;
    clickedAt = performance.now();
    pace.sentAt = Date.now();
    pace.gap = pace.acceptedAt ? pace.sentAt - pace.acceptedAt : 0;
    pace.nextAt = pace.sentAt + pace.interval;
    if (pace.skip) {
      // Do not wait: the answer is matched to this gift when it comes in.
      pace.flights.push({ entry, at: clickedAt, sentAt: pace.sentAt, gap: pace.sentAt - pace.lastAt, status: 0, text: '', done: false });
      pace.steps[0] += profileAt - startAt;
      pace.steps[1] += readyAt - profileAt;
    }
    pace.lastAt = pace.sentAt;
    sending = true;
    button.click();
    sending = false;
    if (pace.skip) {
      await sleep(80); // let the request leave before the window is closed
      return 'flying';
    }

    const end = Date.now() + RESULT_TIMEOUT;
    const done = () => {
      const steps = [profileAt - startAt, readyAt - profileAt, Date.now() - pace.sentAt];
      pace.acceptedAt = pace.sentAt;
      steps.forEach((ms, k) => { pace.steps[k] += ms; });
    };
    let started = false;
    let refusedAt = 0;
    while (!toasts.length && Date.now() < end) {
      // Accepted by Epal's server. The page only says so after reloading the
      // balance, so that message is matched up later.
      if (answer === 200 && pace.early) {
        pace.skip ??= true; // answers can be seen here, so waiting is not needed
        pace.pending.push(entry);
        done();
        return 'sent';
      }
      // Epal's server has accepted the gift, but the page still reloads the
      // balance before it says so.
      if (answer === 200 && next && pace.overlap && !started && !stopRequested) {
        started = true;
        await openAhead(room, next, pace);
        continue;
      }
      if (answer >= 400 && answer < 500) {
        refusedAt ||= Date.now();
        if (Date.now() - refusedAt > REFUSED_WAIT) throw new Rejected(`E-PAL refused it (${answer})`);
      }
      if (location.pathname !== room && Date.now() - pace.sentAt > 3000) break; // no message will come
      await pageChange();
    }
    if (toasts.some((t) => SUCCESS_TEXT.test(t))) {
      done();
      return 'sent';
    }
    if (toasts.length && toasts.every((t) => TOO_FAST_TEXT.test(t))) return 'too fast';
    if (toasts.length) throw new Rejected(`E-PAL says: "${toasts[0].slice(0, 120)}"`);
    if (started) {
      // Probably because of the head start, so do without it from here on.
      pace.overlap = false;
      return 'unclear';
    }
    throw new Unclear('Stopped: E-PAL did not confirm the last gift.');
  }

  const isTextField = (node) => node instanceof HTMLElement
    && (node.isContentEditable || node.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="button"])'));

  function onUserClick() {
    if (!pressing) userClickAt = Date.now();
  }

  // Fills in entry.status and entry.reason for everyone in `entries`.
  // People on mic are gifted the way Epal does it: all of them ticked in its
  // own gift window, and one press on its Gift button. Whoever cannot be
  // reached like that stays 'waiting' and is gifted one by one.
  async function giftMic(room, group, giftName, pace) {
    let dialog = getGiftDialog();
    if (!dialog) {
      if (!opener?.isConnected) return;
      press(opener);
      dialog = await waitFor(getGiftDialog, room, 'The gift window did not open');
    }
    const keyOf = (button) => readListed(button).key;
    await waitFor(() => getGiftDialog() && getListed(getGiftDialog()).length, room, 'The gift window is empty');
    const here = new Set(getListed(getGiftDialog()).map(keyOf));
    const chosen = group.filter((e) => here.has(e.person.key)); // still on mic
    if (!chosen.length) return;
    const wanted = new Set(chosen.map((e) => e.person.key));
    for (const button of getListed(getGiftDialog())) {
      if (isTicked(button) !== wanted.has(keyOf(button))) press(button);
    }
    const tab = getGiftDialog().querySelector('[role="tab"][data-value="REWARD"]');
    if (tab && tab.getAttribute('aria-selected') !== 'true') press(tab);
    const card = await waitFor(() => {
      const found = getGiftDialog() && getCards(getGiftDialog()).find((c) => c.getAttribute('aria-label') === giftName);
      return found && readCard(found).owned !== null ? found : null;
    }, room, `"${giftName}" is not in your Backpack any more`);
    if (!isSelected(card)) press(card);
    const button = await waitFor(() => {
      const d = getGiftDialog();
      const gift = d && getSelectedGift(d);
      const ticked = d ? getListed(d).filter(isTicked).map(keyOf) : [];
      const send = d && getSendButton(d);
      const backpack = d?.querySelector('[role="tab"][data-value="REWARD"]')?.getAttribute('aria-selected') === 'true';
      return backpack && gift && gift.name === giftName && gift.owned >= chosen.length && getQuantity(d) === '1'
        && ticked.length === wanted.size && ticked.every((key) => wanted.has(key))
        && send && !send.disabled && !send.classList.contains('pointer-events-none') ? send : null;
    }, room, 'The gift could not be prepared');

    toasts = [];
    answer = 0;
    pace.answers = [];
    clickedAt = performance.now();
    pace.sentAt = Date.now();
    pace.lastAt = pace.sentAt;
    chosen.forEach((e) => { e.status = 'now'; });
    sending = true;
    button.click();
    sending = false;

    // Epal may use one request for everyone or one each: wait until it is quiet.
    let count = 0;
    let quietSince = Date.now();
    while (!toasts.length && Date.now() - pace.sentAt < RESULT_TIMEOUT) {
      if (pace.answers.length !== count) {
        count = pace.answers.length;
        quietSince = Date.now();
      }
      if (count && Date.now() - quietSince > 500) break;
      await pageChange();
    }
    // The answer can be known a moment after the message.
    const answered = Date.now() + 1000;
    while (!pace.answers.length && toasts.some((t) => !SUCCESS_TEXT.test(t)) && Date.now() < answered) await sleep(50);
    const finish = (status, reason = '') => chosen.forEach((e) => Object.assign(e, { status, reason }));
    const accepted = pace.answers.filter((status) => status === 200).length;
    const error = toasts.find((t) => !SUCCESS_TEXT.test(t));
    if (!error && (toasts.length || (accepted && accepted === pace.answers.length))) {
      finish('sent');
      pace.mic = chosen.length;
      pace.acceptedAt = pace.sentAt;
      if (accepted) pace.skip ??= true;
      if (!toasts.length) pace.pending.push({ group: chosen });
    } else if (error && !accepted && TOO_FAST_TEXT.test(error)) {
      return 'too fast';
    } else if (!accepted && (LEFT_TEXT.test(error)
      || (pace.answers.length && pace.answers.every((status) => status >= 400 && status < 500)))) {
      // One person who left is enough for Epal to turn down the gift for all of
      // them. Nobody received it, so try again without whoever left.
      finish('waiting');
      const { people } = await fetchPeople(room);
      const gone = people ? chosen.filter(({ person }) => person.id && !people.some((p) => p.id === person.id)) : [];
      gone.forEach((e) => Object.assign(e, { status: 'missed', reason: 'Left the lobby' }));
      if (gone.length) return 'without them';
    } else if (error) {
      finish('missed', `E-PAL says: "${error.slice(0, 120)}"${accepted ? ', check the chat' : ''}`);
    } else {
      finish('missed', 'Not confirmed by E-PAL, check the chat');
    }
  }

  async function giftAll(room, entries, giftName, onProgress) {
    // No fixed wait: each gift starts as soon as Epal has confirmed the last one.
    const pace = { interval: 0, nextAt: 0, sentAt: 0, acceptedAt: 0, gap: 0, steps: [0, 0, 0], opened: null, overlap: true, early: true, pending: [],
      // null until the first gift shows that Epal's answers can be seen.
      answers: [], mic: 0, skip: null, loading: null, flights: [], lastAt: 0, slowedAt: 0 };
    const queue = [...entries];
    const flying = () => pace.flights.filter((f) => !f.done);
    const miss = (entry, reason) => {
      entry.status = 'missed';
      entry.reason = reason;
      fails++;
    };
    const tooFast = (entry, sentAt, gap) => {
      result.slowed++;
      if (sentAt >= pace.slowedAt) pace.interval = Math.max(pace.interval, Math.min(gap, 10000)) + INTERVAL_STEP;
      pace.slowedAt = Date.now();
      pace.nextAt = Date.now() + RETRY_DELAY;
      queue.unshift(entry);
    };
    const result = { message: '', slowed: 0, seconds: 0, steps: pace.steps };
    let fails = 0; // in a row
    // Epal answered a gift that was not waited for.
    const land = async (flight, status) => {
      flight.status = status;
      const { entry } = flight;
      if (status === 200) {
        flight.done = true;
        entry.status = 'sent';
        fails = 0;
        pace.acceptedAt = Math.max(pace.acceptedAt, flight.sentAt);
        pace.steps[2] += Date.now() - flight.sentAt;
        pace.pending.push(entry);
        return;
      }
      pace.skip = false; // careful from here on
      await sleep(400); // the message on the page tells why
      if (TOO_FAST_TEXT.test(flight.text) || (status === 429 && !flight.text)) tooFast(entry, flight.sentAt, flight.gap);
      else if (flight.text) miss(entry, `E-PAL says: "${flight.text.slice(0, 120)}"`);
      else if (status >= 400 && status < 500) queue.unshift(entry); // refused; the retry shows why
      else miss(entry, 'Not confirmed by E-PAL, check the chat');
      flight.done = true;
    };
    // Waits until few enough gifts are still unanswered.
    const landed = async (all = false) => {
      while (flying().length > (!all && pace.skip && queue.length ? MAX_FLYING - 1 : 0)) {
        for (const flight of flying()) {
          if (flight.status || Date.now() - flight.sentAt < RESULT_TIMEOUT) continue;
          pace.skip = false;
          flight.done = true;
          miss(flight.entry, 'Not confirmed by E-PAL, check the chat');
        }
        await sleep(20);
      }
    };
    // Messages come in the same order as the gifts they are about.
    const onToast = async (text) => {
      if (location.pathname !== room) return; // about something else
      if (!pace.pending.length && !flying().length) return toasts.push(text);
      if (SUCCESS_TEXT.test(text)) return pace.pending.shift();
      // Most likely about the oldest gift without a message. Taken out right
      // away, so a message that comes in meanwhile is not matched to it.
      const entry = pace.pending.shift();
      // An error can also be about a gift that is being sent right now.
      if (!answer || flying().length) await sleep(150);
      const refused = flying().find((f) => f.status && !f.text);
      if (refused) {
        refused.text = text;
        if (entry) pace.pending.unshift(entry);
        return;
      }
      if ((answer && answer !== 200) || !entry) {
        if (entry) pace.pending.unshift(entry);
        return toasts.push(text);
      }
      pace.skip = false;
      pace.early = false; // wait for the message from here on
      if (entry.group) {
        // Never sent again: some of them may have received it.
        entry.group.forEach((e) => miss(e, `E-PAL says: "${text.slice(0, 120)}", check the chat`));
        fails = 1;
        return;
      }
      if (TOO_FAST_TEXT.test(text)) {
        entry.status = 'waiting';
        return tooFast(entry, Date.now(), 1000);
      }
      miss(entry, `E-PAL says: "${text.slice(0, 120)}"`);
    };
    const startedAt = Date.now();
    const observer = new MutationObserver((mutations) => {
      for (const { addedNodes } of mutations) {
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          const found = node.matches('[data-sonner-toast]') ? [node] : node.querySelectorAll('[data-sonner-toast]');
          for (const toast of found) onToast(toast.textContent.trim());
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // Tells when Epal's own request was answered, not what it contains.
    const requests = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const url = entry.name.split('?')[0];
        if (/\/viewer-state$/.test(url)) profileAnswers++;
        if (!/\/gift-sends$/.test(url)) continue;
        if (entry.startTime >= clickedAt) pace.answers.push(entry.responseStatus);
        const flight = pace.flights.findLast((f) => f.at <= entry.startTime);
        if (flight && !flight.status) land(flight, entry.responseStatus || -1);
        else if (entry.startTime >= clickedAt) answer = entry.responseStatus;
      }
    });
    requests.observe({ type: 'resource' });
    document.addEventListener('pointerdown', onUserClick, true);
    document.documentElement.toggleAttribute('data-epalext-gifting', true); // hides the popups
    let opened = false;
    let lastAt = 0;
    try {
      let group = entries.filter((e) => e.mic);
      let left = 0; // times someone turned out to have left
      for (let tries = 1; group.length; tries++) {
        onProgress(`Gifting ${group.length === 1 ? group[0].person.name : `${group.length} on mic`}`);
        let outcome;
        try {
          outcome = await giftMic(room, group, giftName, pace);
        } catch (error) {
          if (!(error instanceof StepFailed)) throw error; // nothing was sent yet
        }
        if (outcome === 'without them') {
          group = group.filter((e) => e.status === 'waiting');
          if (++left < MAX_MISSES) continue;
          break; // one by one from here on
        }
        if (outcome !== 'too fast') break;
        result.slowed++;
        if (tries >= MAX_TRIES) throw new Stop('Stopped: E-PAL keeps saying it is too frequent. Try again later.');
        onProgress('E-PAL says it is too frequent. Waiting a moment...');
        const until = Date.now() + RETRY_DELAY * 2 ** (tries - 1);
        while (Date.now() < until) {
          checkStop(room);
          await sleep(50);
        }
      }
      userClickAt = 0;
      group.forEach((e) => { if (e.status === 'now') e.status = 'waiting'; });
      queue.splice(0, queue.length, ...entries.filter((e) => e.status === 'waiting'));
      for (;;) {
        await landed();
        if (fails >= MAX_FAILS) throw new Stop(`Stopped: ${MAX_FAILS} people in a row could not be gifted.`);
        const entry = queue.shift();
        if (!entry) {
          lastAt = Date.now(); // everything is accepted, only messages are left
          if (pace.pending.length) onProgress('Sent. Checking the last messages...');
          // A late error can still put someone back in the queue.
          const end = Date.now() + CONFIRM_TIMEOUT;
          while (!queue.length && pace.pending.length && Date.now() < end) {
            checkStop(room);
            await sleep(50);
          }
          if (queue.length) {
            lastAt = 0;
            continue;
          }
          break;
        }
        const { person } = entry;
        const next = queue[0]?.person;
        entry.status = 'now';
        let misses = 0;
        let interruptions = 0;
        for (let tries = 1; ;) {
          while (!getRoster()) {
            checkStop(room);
            // Without the copy of the chat it is only opened once, so you can leave.
            if (getTabs().room && (!opened || canCover())) {
              await openRoster(room);
            } else {
              onProgress('Waiting: go back to Room Details to continue.');
              await sleep(100);
            }
          }
          if (!opened) {
            opened = true;
            onProgress('Loading the profiles...');
            try {
              result.preload = await preload(room, [entry, ...queue].map((e) => e.person));
            } catch (error) {
              if (!(error instanceof StepFailed)) throw error;
            }
          }
          if (userClickAt) pace.opened = null; // that click closed it
          userClickAt = 0;
          onProgress(`Gifting ${person.name}`);
          const focused = document.activeElement;
          let outcome;
          try {
            outcome = await giftOne(room, entry, next, giftName, pace);
          } catch (error) {
            if (error instanceof StepFailed && !(error instanceof Interrupted)) {
              // Do less at once, one step at a time.
              if (pace.skip) pace.skip = false;
              else pace.early = false;
              await landed(true);
            }
            // Often a click elsewhere on the page that closed the popup.
            if (error instanceof Interrupted ? ++interruptions < MAX_INTERRUPTIONS
              : error instanceof StepFailed && ++misses < MAX_MISSES) continue;
            entry.reason = error.message;
            if (error instanceof Unclear) {
              entry.status = 'missed';
              entry.reason = 'Not confirmed by E-PAL, check the chat';
            }
            if (!(error instanceof StepFailed || error instanceof Rejected)) throw error;
            outcome = 'failed';
          }
          if (outcome === 'sent') entry.status = 'sent';
          if (outcome === 'unclear') {
            entry.status = 'missed';
            entry.reason = 'Not confirmed by E-PAL, check the chat';
          }
          if (outcome === 'left') entry.reason = 'Left the lobby';
          if (outcome === 'left' || outcome === 'failed') entry.status = 'missed';
          if (outcome === 'failed' && ++fails >= MAX_FAILS) throw new Stop(`Stopped: ${MAX_FAILS} people in a row could not be gifted.`);
          if (outcome === 'sent') fails = 0;
          if (isTextField(focused) && focused !== document.activeElement) {
            focused.focus({ preventScroll: true });
          }
          if (outcome !== 'too fast') break;
          result.slowed++;
          if (tries >= MAX_TRIES) throw new Stop('Stopped: E-PAL keeps saying it is too frequent. Try again later.');
          pace.interval = Math.max(pace.interval, Math.min(pace.gap, 10000)) + INTERVAL_STEP;
          pace.nextAt = Date.now() + RETRY_DELAY * 2 ** (tries - 1);
          tries++;
          onProgress('E-PAL says it is too frequent. Waiting a moment...');
        }
      }
      await closePopups(room);
      result.message = 'All done.';
    } catch (error) {
      result.message = error instanceof Stop ? error.message : `Stopped by an error: ${error.message}`;
    } finally {
      const end = Date.now() + CONFIRM_TIMEOUT;
      await landed(true);
      while (pace.pending.length && Date.now() < end && location.pathname === room) await sleep(50);
      result.quiet = pace.pending.length;
      observer.disconnect();
      requests.disconnect();
      // A profile that is still loading would pop up after the run.
      const loaded = Date.now() + 3000;
      while (pace.loading && !pace.loading() && Date.now() < loaded && location.pathname === room) await sleep(50);
      if (location.pathname === room && hasPopup()) pressEscape();
      document.removeEventListener('pointerdown', onUserClick, true);
      userClickAt = 0;
      document.documentElement.removeAttribute('data-epalext-gifting');
      for (const entry of entries) {
        if (entry.status === 'sent' || entry.status === 'missed') continue;
        entry.status = 'missed';
        entry.reason = 'Not sent, the run stopped first';
      }
      result.mic = pace.mic;
      result.interval = pace.interval / 1000;
      result.seconds = ((lastAt || Date.now()) - startedAt) / 1000;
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

  // The tracker sits right under the side panel's tabs, on top of the room
  // banner, so it covers neither the messages nor the text box.
  function placeTracker() {
    const box = document.getElementById(TRACKER_ID);
    if (!box) return;
    const side = getTabs().list?.closest('[data-voice-room-right-panel]');
    box.toggleAttribute('data-docked', !!side);
    if (!side) return; // the style sheet puts it in the corner
    const area = side.getBoundingClientRect();
    const top = getTabs().list.getBoundingClientRect().bottom + 10;
    box.style.setProperty('--left', `${area.left + 12}px`);
    box.style.setProperty('--top', `${top}px`);
    box.style.setProperty('--width', `${area.width - 24}px`);
    box.style.setProperty('--height', `${Math.max(area.bottom - top - 90, 160)}px`);
  }

  function openTracker(gift, entries) {
    document.getElementById(TRACKER_ID)?.remove();
    const button = el('button', { type: 'button', textContent: 'Stop' });
    const title = el('strong', { textContent: `Gifting ${gift.name}` });
    const count = el('span', { className: 'count' });
    const bar = el('progress', { max: entries.length, value: 0 });
    const text = el('p');
    text.setAttribute('role', 'status');
    const received = el('span', { className: 'received' });
    const missed = el('span', { className: 'missed' });
    const box = el('div', { id: TRACKER_ID },
      el('header', {}, el('img', { src: gift.icon, alt: '' }), title, count, button),
      bar,
      el('div', { className: 'line' }, text, received, missed));
    button.addEventListener('click', () => {
      if (!busy) return box.remove();
      stopRequested = true;
      button.disabled = true;
      text.textContent = 'Stopping...';
    });

    const update = (message) => {
      const sent = entries.filter((e) => e.status === 'sent').length;
      const gone = entries.filter((e) => e.status === 'missed').length;
      bar.value = sent + gone;
      count.textContent = `${sent + gone} / ${entries.length}`;
      received.textContent = `${sent} received`;
      missed.textContent = gone ? `${gone} missed` : '';
      if (!stopRequested || !busy) text.textContent = message;
      placeTracker();
      return sent;
    };

    const section = (name, className, list) => (list.length ? [
      el('h4', { className, textContent: `${name} (${list.length})` }),
      el('ul', {}, ...list.map(({ person, reason }) => el('li', {},
        el('img', { src: person.avatar, alt: '' }),
        el('span', { className: 'name', textContent: person.name }),
        el('span', { className: 'reason', textContent: reason || '' })))),
    ] : []);

    document.body.append(box);
    update('Starting...');
    return {
      update,
      finish(result) {
        const sent = update('');
        const average = (k) => (result.steps[k] / 1000 / Math.max(1, sent - result.mic)).toFixed(1);
        title.textContent = `${gift.name}: results`;
        text.textContent = [
          result.message,
          `${sent} of ${entries.length} gifts sent.`,
          sent > 1 ? `Took ${Math.round(result.seconds)}s, ${(result.seconds / sent).toFixed(1)}s per gift.` : '',
          result.preload || '',
          result.quiet ? `${result.quiet} accepted by E-PAL's server without a message on the page.` : '',
          // Shows which step is worth speeding up.
          result.mic > 1 ? `${result.mic} on mic in one go, with E-PAL's own button.` : '',
          sent - result.mic > 1 ? `Profile ${average(0)}s, gift window ${average(1)}s, confirmation ${average(2)}s.` : '',
          result.slowed ? `E-PAL said "too frequent" ${result.slowed} time${result.slowed === 1 ? '' : 's'}, now ${result.interval.toFixed(1)}s between gifts.` : '',
        ].filter(Boolean).join(' ');
        // Missed people first: they are the ones that need attention.
        box.append(el('div', { className: 'results' },
          ...section('Missed', 'missed', entries.filter((e) => e.status === 'missed')),
          ...section('Received', 'received', entries.filter((e) => e.status === 'sent'))));
        box.setAttribute('data-finished', '');
        button.disabled = false;
        button.textContent = 'Close';
        placeTracker();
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
      let found = await fetchPeople(room);
      const { problem } = found;
      if (problem) {
        const { online } = await openRoster(room);
        found = { online, people: await collectPeople(room) };
      }
      const { online, people } = found;
      if (!dialog.isConnected) {
        keepUntil = Date.now() + 60000;
        addWhenOpened = room;
        showMessage(`E-PAL closed the gift window. Open it again and everyone is added by themselves. (Reason: ${problem})`);
        return;
      }
      const listed = getListed(dialog);
      const keys = new Set(listed.map((b) => readListed(b).key));
      let free = MAX_PEOPLE - listed.filter(isTicked).length;
      const avatars = people.filter((p) => !keys.has(p.key) && !globalThis.epalextIgnored?.(p)).map((person) => {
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

  // Only gifts from the Backpack can go to the lobby, so it is only offered there.
  function followTab(dialog, box) {
    const update = () => {
      if (!box.isConnected) return watcher.disconnect();
      const hidden = dialog.querySelector('[role="tab"][data-value="REWARD"]')?.getAttribute('aria-selected') !== 'true';
      if (box.hidden !== hidden) box.hidden = hidden;
    };
    const watcher = new MutationObserver(update);
    watcher.observe(dialog, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
    update();
  }

  // The window is made larger than Epal expects, so it can end up partly off
  // the screen. `translate` adds to the position Epal itself has set.
  function keepOnScreen(dialog) {
    const holder = dialog.parentElement;
    let x = 0;
    let y = 0;
    const place = () => {
      if (!dialog.isConnected || !dialog.hasAttribute('data-epalext-large')) return stop();
      const r = holder.getBoundingClientRect();
      const shift = (start, size, room) => Math.max(EDGE, Math.min(start, room - EDGE - size)) - start;
      const newX = Math.round(shift(r.left - x, r.width, document.documentElement.clientWidth));
      const newY = Math.round(shift(r.top - y, r.height, window.innerHeight));
      if (newX === x && newY === y) return;
      x = newX;
      y = newY;
      holder.style.setProperty('translate', `${x}px ${y}px`);
    };
    const resized = new ResizeObserver(place);
    const moved = new MutationObserver(place);
    const stop = () => {
      resized.disconnect();
      moved.disconnect();
      window.removeEventListener('resize', place);
    };
    resized.observe(holder);
    moved.observe(holder, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', place);
    place();
  }

  // Everything here is for lobbies only. Epal changes pages without reloading,
  // so whatever was changed is put back when you leave one.
  function leaveLobby() {
    document.documentElement.removeAttribute('data-epalext-gifting');
    for (const dialog of document.querySelectorAll('[data-epalext-large]')) {
      dialog.removeAttribute('data-epalext-large');
      dialog.parentElement?.style.removeProperty('translate');
      getBox(dialog)?.remove();
    }
    hideChat();
  }

  let wasInLobby = false;
  function followPage() {
    if (!inLobby() || (!isOn() && !busy)) {
      if (wasInLobby) leaveLobby();
      wasInLobby = false;
      return;
    }
    wasInLobby = true;
    addBox();
    settleChat();
    raisePopups();
    if (!selfRead) learnSelf();
  }

  function addBox() {
    if (busy || !isOn()) return;
    const dialog = getGiftDialog();
    if (!dialog || getBox(dialog)) return;
    // The lobby's own gift window has an "All" checkbox; the one in private
    // messages is left alone.
    if (![...dialog.querySelectorAll('[role="checkbox"]')].some((c) => !c.closest('[data-im-gift-scroll]'))) return;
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
    followTab(dialog, box);
    opener = lastButton && Date.now() - lastButton.at < 5000 ? lastButton.button : null;
    dialog.setAttribute('data-epalext-large', '');
    keepOnScreen(dialog);
    if (addWhenOpened === location.pathname && Date.now() < keepUntil) toggleLobby(dialog, box);
    addWhenOpened = '';
  }

  // Epal's own Gift button sends to the lobby once people from it are added.
  function onGiftClick(e) {
    if (sending || !inLobby()) return;
    const dialog = getGiftDialog();
    const box = dialog && getBox(dialog);
    const button = e.target.closest?.('button');
    if (!box || box.hidden || !button || button !== getSendButton(dialog)) return;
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

    // Epal lists people on mic, or the one person whose profile it came from.
    const onMic = new Set(getListed(dialog).map((b) => readListed(b).key));
    busy = true;
    stopRequested = false;
    const room = location.pathname;
    try {
      if (!await confirmSend(gift, people) || !isOn()) return;
      const entries = people.map((person) => ({ person, mic: onMic.has(person.key), status: 'waiting', reason: '' }));
      const tracker = openTracker(gift, entries);
      placeChat();
      const result = await giftAll(room, entries, gift.name, tracker.update);
      busy = false;
      tracker.finish(result);
    } catch (error) {
      showMessage(error.message);
    } finally {
      busy = false;
      keepUntil = 0;
      settleChat();
      followPage();
    }
  }

  // Version 0.8.0 and older saved who was gifted.
  try {
    chrome.storage.local.remove('giftedRecently');
  } catch {}

  try {
    chrome.storage.local.get('self', (saved) => { self ??= saved?.self ?? null; });
  } catch {}

  // What opened the gift window, to open it again for the people on mic.
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('button, [role="button"]');
    if (!pressing && !busy && button && !button.closest('[data-im-gift-scroll], [id^="epalext"], .epalext-lobby')) lastButton = { button, at: Date.now() };
  }, true);
  document.addEventListener('click', onGiftClick, true);
  document.addEventListener('focusout', () => setTimeout(settleChat));
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    document.addEventListener(type, onTabEvent, true);
  }
  window.addEventListener('resize', () => {
    placeTracker();
    placeChat();
  });
  setInterval(prepare, 500);
  new MutationObserver(followPage).observe(document.body, { childList: true, subtree: true });
  globalThis.epalextFeatures.follow(() => {
    if (!isOn() && (busy || loading)) stopRequested = true; // tidied up once it has stopped
    if (!isOn()) keepUntil = 0;
    if (!isOn() && !busy) settleChat();
    followPage();
  });
})();
