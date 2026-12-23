// Ignoring people: everything of theirs is hidden on this computer only.
// Nothing is sent to Epal, so they cannot notice.
(() => {
  'use strict';

  const ALBUM = /\/album\/(\d+)\//; // the user id in an avatar's address
  const LOBBY_PATH = /\/chill\/chatroom\//;
  const HIDDEN = 'data-epalext-ignored';
  const CHAT = '[data-voice-room-right-panel], [data-voice-room-chat-panel]';
  const GIFT_WINDOW = '[data-im-gift-scroll]';
  const isProfile = globalThis.epalextIsProfile;
  const MAX_ROW = 320; // px; anything taller is more than one row of a list
  const SMALL_ROW = 160;
  const UNDO_TIME = 8000;

  const features = globalThis.epalextFeatures;
  // { id, name, avatar, sure }; id is null for people without a picture, and
  // `sure` is set once the name comes from where Epal shows nothing else.
  let ignored = [];
  const active = () => (features.isOn('ignore') ? ignored : []); // whom to hide now

  const albumOf = (img) => img.getAttribute('src')?.match(ALBUM)?.[1] ?? null;
  // Animated frames bring their own <style>, which is not text to read.
  const textOf = (node) => (node.querySelector('style, script')
    ? [...node.childNodes].map((child) => (child.nodeType === Node.TEXT_NODE ? child.data
      : child.nodeType === Node.ELEMENT_NODE && !child.matches('style, script') ? textOf(child) : '')).join('')
    : node.textContent).trim();
  const same = (a, b) => (a.id || b.id ? a.id === b.id : a.name === b.name);
  const isIgnored = (person) => ignored.some((p) => same(p, person));
  globalThis.epalextIgnored = (person) => active().some((p) => same(p, person)); // for giftall.js

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // --- Finding what to hide ---

  // The element that holds the lines of a chat: the part that scrolls, or what
  // is in it when that is a single wrapper.
  const scrollers = new WeakMap();
  function getLines(node, panel) {
    let scroller = scrollers.get(node);
    if (!scroller?.contains(node)) {
      scroller = node;
      while (scroller !== panel && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
      if (scroller === panel && !/auto|scroll/.test(getComputedStyle(panel).overflowY)) return null;
      scrollers.set(node, scroller);
    }
    let list = scroller;
    while (list.childElementCount === 1 && list.firstElementChild !== node && list.firstElementChild.contains(node)) list = list.firstElementChild;
    return list;
  }

  function getLine(node, panel) {
    const list = getLines(node, panel);
    if (!list) return null;
    let line = node;
    while (line && line.parentElement !== list) line = line.parentElement;
    return line;
  }

  // A line is about whoever it names first: "[34] caede has entered the room".
  function startsWith(line, text) {
    const range = document.createRange();
    range.setStart(line, 0);
    range.setEnd(text, 0);
    return !/\p{L}/u.test(range.toString());
  }

  function findInChat(panel, found) {
    const names = new Map(active().filter((p) => p.name).map((p) => [p.name, p]));
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const value = text.data.trim().replace(/\s*[:\uFF1A]$/, '');
      const person = names.get(value);
      if (!person || text.parentElement.closest('button[aria-haspopup="dialog"]')?.querySelector('p')) continue; // the member list
      const line = getLine(text.parentElement, panel);
      if (!line || !startsWith(line, text)) continue;
      // Someone else with the same name, when there is a picture to tell.
      const others = [...line.querySelectorAll('img')].map(albumOf).filter(Boolean);
      if (person.id && others.length && !others.includes(person.id)) continue;
      found.add(line);
    }
    for (const row of panel.querySelectorAll('button[aria-haspopup="dialog"]')) {
      const name = row.querySelector('p')?.textContent.trim();
      if (!name) continue;
      const id = [...row.querySelectorAll('img')].map(albumOf).find(Boolean) ?? null;
      const person = active().find((p) => same(p, { id, name }));
      if (!person) continue;
      found.add(row);
      if (person.name !== name || !person.sure) rename(person, name, true);
    }
    for (const img of findPictures(panel)) {
      const line = getLine(img, panel);
      const first = line && [...line.querySelectorAll('img')].map(albumOf).find(Boolean);
      // Not a whole list that happens to be in there.
      if (first === albumOf(img) && new Set([...line.querySelectorAll('img')].map(albumOf).filter(Boolean)).size === 1) found.add(line);
    }
  }

  const findPictures = (root) => active().filter((p) => p.id)
    .flatMap((p) => [...root.querySelectorAll(`img[src*="/album/${p.id}/"]`)]);

  // Epal's own rows: a wide button in the side bar and the message list, and a
  // block with a line under it in following and followers. Carousels have slides.
  const ROW_BUTTON = 'button.w-full.text-left';
  const PLACE = '.absolute.left-0.right-0';
  const ROW_BLOCK = '.swiper-slide, .border-b.border-outline-normal';
  // Posts, comments and cards that recommend people are articles of any height.
  // Most are the only thing in a link, an item of a list or, for comments, a
  // plain block, which goes with them. Replies to a comment are inside it.
  function getCard(article) {
    const holder = article.parentElement;
    const isComment = article.matches('.bg-transparent')
      || [...holder.parentElement.children].some((other) => other !== holder && other.matches('div') && other.firstElementChild?.matches('article'));
    const card = holder.childElementCount === 1 && (holder.matches('a, li') || (holder.matches('div') && isComment)) ? holder : article;
    const isCard = card === holder || [...holder.children].some((other) => other !== card && other.matches('article'));
    return isCard ? card : null;
  }

  const firstAlbum = (node) => [...node.querySelectorAll('img')].map(albumOf).find(Boolean);

  function findCard(img) {
    const article = img.closest('article');
    const card = article && getCard(article);
    // Whose card it is shows first; others can be pictured further down.
    return card && firstAlbum(card) === albumOf(img) ? card : null;
  }

  // Some cards show other pictures than the one of the profile. Those are known
  // by the id in a link or picture, or by the exact name as the title.
  function findCardsWithoutPicture() {
    const people = active();
    const cards = [];
    for (const article of document.querySelectorAll('article')) {
      if (article.closest('[role="dialog"]') || firstAlbum(article)) continue;
      const card = getCard(article);
      if (!card) continue;
      const titles = [...article.querySelectorAll('h1, h2, h3, h4')].map((title) => title.textContent.trim());
      const links = [card, ...card.querySelectorAll('a[href], img[src]')]
        .map((node) => node.getAttribute('href') ?? node.getAttribute('src') ?? '').join(' ');
      if (people.some((p) => (p.name && titles.includes(p.name))
        || (p.id && p.id.length > 3 && new RegExp(`(^|\\D)${p.id}(\\D|$)`).test(links)))) cards.push(card);
    }
    return cards;
  }

  function findKnownRow(img) {
    const card = findCard(img);
    if (card) return card;
    let row = img.closest(ROW_BUTTON) ?? img.closest(ROW_BLOCK);
    if (!row || !textOf(row) || row.getBoundingClientRect().height > MAX_ROW) return null;
    if ([...row.querySelectorAll('img')].some((other) => (albumOf(other) ?? albumOf(img)) !== albumOf(img))) return null;
    // The message list puts each button in a place of its own.
    const place = row.closest(PLACE);
    if (place && place.querySelectorAll(ROW_BUTTON).length === 1) row = place;
    return row;
  }

  // Their row in any other list, where it goes by what is around: the largest element with
  // only them in it, next to others like it. When unsure, nothing is hidden.
  function findRow(img) {
    const id = albumOf(img);
    const isRow = (node) => node.matches('li, a, button, [role="listitem"], [role="option"], [role="row"]');
    // An item of a list with only them in it, such as a notification, can be tall.
    const item = img.closest('li');
    if (item && textOf(item) && !item.querySelector('textarea, [role="tablist"], main')
      && [...item.querySelectorAll('img')].every((other) => (albumOf(other) ?? id) === id)) return item;
    let fallback = null;
    for (let node = img; node.parentElement && node !== document.body; node = node.parentElement) {
      const parent = node.parentElement;
      if (node.matches('main, header, nav, form, [role="dialog"], [role="main"]')
        || node.querySelector('textarea, [role="tablist"], main') || node.getBoundingClientRect().height > MAX_ROW) break;
      // The first or last row can look a little different, so a small one next
      // to someone else's is enough too.
      const isLike = (other) => other !== node && other.tagName === node.tagName && other.querySelector('img') && textOf(other)
        && (other.className === node.className || (node.getBoundingClientRect().height <= SMALL_ROW
          && [...other.querySelectorAll('img')].some((i) => albumOf(i) && albumOf(i) !== id)));
      if (textOf(node) && [...parent.children].some(isLike)) return node;
      if (isRow(node) && textOf(node)) fallback = node;
      if ([...parent.querySelectorAll('img')].some((other) => (albumOf(other) ?? id) !== id)) {
        return isRow(node) && textOf(node) ? node : fallback;
      }
    }
    return fallback;
  }

  // --- Names in your wallet ---
  // Transactions have to stay complete, so only the name is covered there.

  const COVERED = 'data-epalext-covered-name';
  const covers = new Map(); // element with the name -> { button, name, shown }
  const getWallets = () => [...document.querySelectorAll('table.wallet-transaction-table')].map((table) => table.closest('section') ?? table);

  function coverNames(wallets) {
    const names = new Set(features.isOn('ignoreWallet') ? ignored.map((p) => p.name).filter(Boolean) : []);
    const found = new Set();
    for (const wallet of names.size ? wallets : []) {
      const walker = document.createTreeWalker(wallet, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (names.has(text.data.trim())) found.add(text.parentElement);
      }
    }
    for (const [node, { button }] of covers) {
      if (found.has(node) && node.isConnected) continue;
      node.removeAttribute(COVERED);
      button.remove();
      covers.delete(node);
    }
    for (const node of found) {
      const name = node.textContent.trim();
      let cover = covers.get(node);
      if (!cover) {
        cover = { button: el('button', { type: 'button', className: 'epalext-show-name' }), name, shown: false };
        const { button } = cover;
        button.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation(); // the row may be clickable
          covers.get(node).shown = !covers.get(node).shown;
          update();
        });
        covers.set(node, cover);
      }
      if (cover.name !== name) Object.assign(cover, { name, shown: false }); // another transaction now
      const label = cover.shown ? 'Hide' : 'Show';
      if (cover.button.textContent !== label) cover.button.textContent = label;
      if (node.hasAttribute(COVERED) === cover.shown) node.toggleAttribute(COVERED, !cover.shown);
      if (node.nextSibling !== cover.button) node.after(cover.button);
    }
  }

  // --- On mic ---
  // Their place on stage stays, but picture, frame, name and medals are covered.

  const COVERED_PICTURE = 'data-epalext-covered-picture';
  const COVERED_ON_MIC = 'data-epalext-covered-on-mic';
  const COVERED_MEDAL = 'data-epalext-covered-medal';

  // The name is close to the picture: look in everything around it that
  // pictures nobody else.
  function findNames(img, names) {
    const id = albumOf(img);
    let place = img;
    for (let up = img.parentElement; up && !up.matches('body, main'); up = up.parentElement) {
      if (up.querySelector(`${CHAT}, [role="dialog"], textarea`)) break;
      if ([...up.querySelectorAll('img')].some((other) => (albumOf(other) ?? id) !== id)) break;
      place = up;
    }
    const walker = document.createTreeWalker(place, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (names.has(text.data.trim())) found.push(text.parentElement);
    }
    return found;
  }

  // The medals next to a name, with a number on some.
  const MEDIA = 'img, svg, canvas, video';
  function findMedals(nameNode) {
    const name = nameNode.textContent.trim();
    const found = [];
    for (let node = nameNode, level = 0; level < 4 && node.parentElement; node = node.parentElement, level++) {
      const row = node.parentElement;
      const rest = textOf(row).replace(name, '').trim();
      if (!/^[\d\s]{0,6}$/.test(rest) || [...row.querySelectorAll('img')].some(albumOf)) break;
      for (const other of row.children) {
        if (other !== node && (other.matches(MEDIA) || other.querySelector(MEDIA))) found.push(other);
      }
    }
    return found;
  }

  // The frame around a picture: about as large or larger, unlike the mic sign.
  function findFrame(img) {
    const size = img.getBoundingClientRect().width;
    const found = new Set();
    for (let up = img.parentElement; size && up && !textOf(up) && up.getBoundingClientRect().width <= size * 3; up = up.parentElement) {
      // An animated frame is a block with a moving background.
      const media = [...up.querySelectorAll('*')].filter((node) => node.matches('img, canvas, video')
        || (!node.querySelector('img') && getComputedStyle(node).backgroundImage !== 'none'));
      if (media.some((other) => other.matches('img') && (albumOf(other) ?? albumOf(img)) !== albumOf(img))) break;
      for (const other of media) {
        if (other !== img && !(other.matches('img') && albumOf(other)) && other.getBoundingClientRect().width >= size * 0.8) found.add(other);
      }
    }
    return [...found];
  }

  function mark(attribute, found) {
    for (const node of document.querySelectorAll(`[${attribute}]`)) if (!found.has(node)) node.removeAttribute(attribute);
    for (const node of found) if (!node.hasAttribute(attribute)) node.setAttribute(attribute, '');
  }

  function coverOnMic(pictures) {
    const names = new Set(ignored.map((p) => p.name).filter(Boolean));
    mark(COVERED_PICTURE, new Set(pictures));
    const nameNodes = new Set(pictures.flatMap((img) => findNames(img, names)));
    mark(COVERED_ON_MIC, nameNodes);
    mark(COVERED_MEDAL, new Set([...[...nameNodes].flatMap(findMedals), ...pictures.flatMap(findFrame)]));
  }

  // --- Closing the gaps ---
  // The message list puts every row at a fixed distance from the top, so those
  // below a hidden row are moved up. It also only has the rows around what is in
  // view: a hidden one that is no longer there is remembered, or the others
  // would jump while scrolling.

  const HIDDEN_PLACE = 'data-epalext-ignored-place';
  const SHIFT = '--epalext-shift';
  const lists = new Map(); // element with the rows -> { gaps: user id -> { top, size }, observer }

  function setShift(place, shift) {
    if ((parseFloat(place.style.getPropertyValue(SHIFT)) || 0) === shift) return;
    if (shift) place.style.setProperty(SHIFT, `${shift}px`);
    else place.style.removeProperty(SHIFT);
  }

  function closeGaps(places) {
    for (const place of places) {
      const list = place.parentElement;
      if (lists.has(list)) continue;
      const observer = new MutationObserver((changes) => {
        if (changes.some((change) => change.target.parentElement === list)) update(); // a row got another position
      });
      observer.observe(list, { subtree: true, attributes: true, attributeFilter: ['style'] });
      lists.set(list, { gaps: new Map(), observer });
    }
    const people = new Set(active().map((p) => p.id));
    for (const [list, { gaps, observer }] of lists) {
      if (list.isConnected && !list.getClientRects().length) continue; // not shown now
      const start = list.getBoundingClientRect().top;
      const rows = [...list.children].filter((node) => node.matches(PLACE)).map((node) => {
        const box = node.getBoundingClientRect();
        const shift = parseFloat(node.style.getPropertyValue(SHIFT)) || 0;
        return { node, top: Math.round(box.top - start + shift), height: Math.round(box.height) };
      }).sort((a, b) => a.top - b.top);
      // What is remembered goes when it should be among the rows but is not.
      for (const [id, { top }] of gaps) {
        if (!people.has(id) || !rows.length || (top >= rows[0].top && top <= rows.at(-1).top)) gaps.delete(id);
      }
      rows.forEach(({ node, top, height }, i) => {
        if (places.has(node)) gaps.set(firstAlbum(node), { top, size: i + 1 < rows.length ? rows[i + 1].top - top : height });
      });
      for (const { node, top } of rows) {
        setShift(node, [...gaps.values()].reduce((sum, gap) => (gap.top < top ? sum + gap.size : sum), 0));
      }
      if (gaps.size && list.isConnected) continue;
      observer.disconnect();
      lists.delete(list);
    }
  }

  function hideAll() {
    const wallets = getWallets();
    coverNames(wallets);
    const found = new Set();
    const onMic = [];
    if (active().length) {
      const inLobby = LOBBY_PATH.test(location.pathname);
      const panels = inLobby ? [...document.querySelectorAll(CHAT)] : [];
      for (const panel of panels) findInChat(panel, found);
      for (const toast of document.querySelectorAll('[data-sonner-toast]')) {
        if (findPictures(toast).length) found.add(toast);
      }
      for (const card of findCardsWithoutPicture()) {
        if (!wallets.some((p) => p.contains(card))) found.add(card);
      }
      for (const img of findPictures(document)) {
        if (img.closest('[data-sonner-toast], [id^="epalext"]') || [...panels, ...wallets].some((p) => p.contains(img))) continue;
        const dialog = img.closest('[role="dialog"]');
        // Gift windows stay complete, so nobody is gifted unseen; an open
        // profile was opened on purpose.
        if (dialog && (dialog.querySelector(GIFT_WINDOW) || isProfile(dialog))) continue;
        // In a lobby only known rows are hidden; the rest is people on mic.
        const onStage = inLobby && !dialog && !img.closest('[data-base-ui-portal]');
        const row = findKnownRow(img) ?? (onStage ? null : findRow(img));
        if (row) found.add(row);
        else if (onStage && features.isOn('ignoreMic')) onMic.push(img);
      }
    }
    coverOnMic(onMic);
    // Lists reuse their rows for other people, so this is done over each time.
    const places = new Set([...found].filter((node) => node.matches(PLACE)));
    mark(HIDDEN, new Set([...found].filter((node) => !places.has(node))));
    mark(HIDDEN_PLACE, places);
    closeGaps(places);
  }

  // --- Their name ---
  // Chat lines, seats and the wallet go by name, so it has to be right.

  const NOT_A_NAME = /^(?:(?:mic|lv\.?|level|vip)\s*\d+|[\d\s.,:+%]+[km]?|host|co-?host|owner|admin|moderator|mod|guest|new|online|offline|follow(?:ing|ers)?|chat|gift|report|ignore|stop ignoring|you)$/i;

  // The texts closest to a picture that could be a name.
  function getNamesNear(img) {
    const id = albumOf(img);
    for (let up = img.parentElement; up && !up.matches('body, main'); up = up.parentElement) {
      if (up.querySelector(`${CHAT}, textarea`) || [...up.querySelectorAll('img')].some((other) => (albumOf(other) ?? id) !== id)) break;
      const texts = [];
      const walker = document.createTreeWalker(up, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const value = text.data.trim();
        if (value && value.length <= 60 && !NOT_A_NAME.test(value) && !text.parentElement.closest('[class*="epalext"], script, style')) texts.push(value);
      }
      const letters = texts.filter((value) => /\p{L}/u.test(value));
      if (texts.length) return letters.length ? letters : texts;
    }
    return [];
  }

  const isOnStage = (img) => LOBBY_PATH.test(location.pathname) && !img.closest(`${CHAT}, [role="dialog"], [data-base-ui-portal], [data-sonner-toast], [data-voice-room-stage-header], [${HIDDEN}], [id^="epalext"], ${ROW_BUTTON}`);

  // The one name at their pictures on stage, if it is clear.
  function getStageName(id) {
    const names = new Set([...(document.querySelector('[data-voice-room-stage]') ?? document).querySelectorAll(`img[src*="/album/${id}/"]`)].filter(isOnStage)
      .map(getNamesNear).filter((texts) => texts.length === 1).flat());
    return names.size === 1 ? [...names][0] : '';
  }

  // Corrects a name that was not certain when they were ignored.
  function checkNames() {
    for (const person of active()) {
      if (!person.id || person.sure) continue;
      const name = getStageName(person.id);
      if (name && name !== person.name) rename(person, name, false);
    }
  }

  // --- The list of people ---

  function save() {
    try {
      chrome.storage.local.set({ ignored });
    } catch {} // the extension was updated; this tab still works until reloaded
    update();
  }

  function rename(person, name, sure) {
    Object.assign(person, { name, sure }); // chat lines go by name, so keep it current
    queueMicrotask(save);
  }

  function ignore(person) {
    if (!isIgnored(person)) ignored = [...ignored, person];
    save();
    showNotice(person);
  }

  function restore(person) {
    ignored = ignored.filter((p) => !same(p, person));
    save();
  }

  // Their voice is switched off by voice.js, which can reach it.
  let sentVoices = '[]';
  function muteVoices() {
    const ids = JSON.stringify(features.isOn('ignoreVoice') ? active().map((p) => p.id).filter(Boolean) : []);
    if (ids === sentVoices) return;
    sentVoices = ids;
    document.dispatchEvent(new CustomEvent('epalext-voice', { detail: ids }));
  }

  function update() {
    checkNames();
    hideAll();
    muteVoices();
    addButton();
  }

  // --- Our own buttons and windows ---

  function showNotice(person) {
    document.getElementById('epalext-ignore-notice')?.remove();
    const undo = el('button', { type: 'button', textContent: 'Undo' });
    const list = el('button', { type: 'button', textContent: 'Ignored people' });
    const notice = el('div', { id: 'epalext-ignore-notice' }, el('span', { textContent: `${person.name || 'This person'} is ignored` }), undo, list);
    notice.setAttribute('role', 'status');
    undo.addEventListener('click', () => {
      restore(person);
      notice.remove();
    });
    list.addEventListener('click', () => {
      notice.remove();
      showList();
    });
    document.body.append(notice);
    setTimeout(() => notice.remove(), UNDO_TIME);
  }

  function showList() {
    document.getElementById('epalext-ignore-list')?.remove();
    const close = el('button', { type: 'button', className: 'close', textContent: 'Close' });
    const rows = el('ul');
    const fill = () => rows.replaceChildren(...(ignored.length ? ignored.map((person) => {
      const button = el('button', { type: 'button', textContent: 'Stop ignoring' });
      button.addEventListener('click', () => {
        restore(person);
        fill();
      });
      return el('li', {}, person.avatar ? el('img', { src: person.avatar, alt: '' }) : '', el('span', { textContent: person.name || `Person ${person.id}` }), button);
    }) : [el('li', { textContent: 'You are not ignoring anyone.' })]));
    fill();
    const dialog = el('dialog', { id: 'epalext-ignore-list' },
      el('h3', { textContent: 'Ignored people' }),
      el('p', { textContent: 'Hidden for you, on this computer only. They cannot see that you ignore them.' }),
      rows, close);
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    // Keep typing and clicks in here away from Epal's shortcuts and popups.
    for (const type of ['keydown', 'pointerdown', 'mousedown', 'click']) dialog.addEventListener(type, (e) => e.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
  }

  function getProfile(dialog) {
    const img = [...dialog.querySelectorAll('img')].find(albumOf);
    const id = img ? albumOf(img) : null;
    // Medals can have a title as well, but do not show it as text.
    const titles = [...dialog.querySelectorAll('[title]:not(.epalext-ignore *)')].filter((node) => node.title.trim());
    const shown = titles.find((node) => node.textContent.trim() === node.title.trim())?.title.trim() ?? '';
    const name = shown || (id && getStageName(id)) || (img && getNamesNear(img)[0]) || titles[0]?.title.trim() || '';
    return img || name ? { id, name, avatar: img?.src ?? '', sure: !!shown } : null;
  }

  // "Ignore", or "Stop ignoring", in the profile Epal opens when you click
  // someone in a lobby.
  function addButton() {
    if (!features.isOn('ignore')) {
      stopPicking();
      document.querySelectorAll('.epalext-ignore, #epalext-ignore-notice').forEach((node) => node.remove());
      return;
    }
    if (document.documentElement.hasAttribute('data-epalext-gifting')) return;
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (!isProfile(dialog)) {
        dialog.querySelector('.epalext-ignore')?.remove(); // Epal may reuse the window
        continue;
      }
      let button = dialog.querySelector('.epalext-ignore button');
      if (!button) {
        button = el('button', { type: 'button' });
        button.addEventListener('click', () => {
          const person = getProfile(dialog);
          if (!person) return;
          if (isIgnored(person)) return restore(person);
          dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
          ignore(person);
        });
        const list = el('button', { type: 'button', textContent: 'Ignored people' });
        list.addEventListener('click', showList);
        dialog.append(el('div', { className: 'epalext-ignore' }, button, list));
      }
      // Done over each time: the profile may still have been loading before.
      const person = getProfile(dialog);
      const label = person && isIgnored(person) ? 'Stop ignoring' : 'Ignore';
      if (button.textContent === label) continue;
      button.textContent = label;
      button.title = label === 'Ignore' ? 'Hide everything of theirs, only for you' : 'Show and hear them again';
    }
  }

  // "Ignore someone" in the window of the extension's button: the next picture
  // clicked is the one. Cancel or Esc ends it.
  let picking = null; // the message shown meanwhile
  function stopPicking() {
    picking?.remove();
    picking = null;
  }

  function startPicking() {
    stopPicking();
    document.getElementById('epalext-ignore-notice')?.remove();
    const cancel = el('button', { type: 'button', textContent: 'Cancel' });
    cancel.addEventListener('click', stopPicking);
    picking = el('div', { id: 'epalext-ignore-notice' }, el('span', { textContent: 'Click the picture of the person to ignore' }), cancel);
    picking.setAttribute('role', 'status');
    document.body.append(picking);
  }

  try {
    chrome.runtime.onMessage.addListener((message, sender, answer) => {
      if (message?.type !== 'pick' || !features.isOn('ignore')) return;
      startPicking();
      answer(true);
    });
  } catch {}

  // Epal reacts to the press already, so that has to be kept from it as well.
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    document.addEventListener(type, (e) => {
      if (!picking || picking.contains(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  // Everywhere: Alt+click on someone's picture does the same.
  document.addEventListener('click', (e) => {
    if (!(e.altKey || picking) || !features.isOn('ignore') || !(e.target instanceof Element) || e.target.closest('[id^="epalext"]')) return;
    const img = document.elementsFromPoint(e.clientX, e.clientY).find((node) => node.matches('img') && albumOf(node));
    if (!img && !picking) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!img) return; // missed: keep waiting for a picture
    stopPicking();
    const person = { id: albumOf(img), name: '', avatar: img.src };
    if (isIgnored(person)) return;
    const alt = img.alt.trim();
    person.name = getStageName(person.id) || (alt && !/avatar|photo|image|picture|profile/i.test(alt) ? alt : '') || getNamesNear(img)[0] || '';
    ignore(person);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (picking && e.key === 'Escape') {
      e.stopImmediatePropagation();
      return stopPicking();
    }
    if (e.altKey && e.shiftKey && e.code === 'KeyI' && features.isOn('ignore')) showList();
  }, true);

  // --- Keeping up with the page ---

  try {
    chrome.storage.local.get('ignored', (saved) => {
      ignored = saved?.ignored ?? [];
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.ignored) return;
      ignored = changes.ignored.newValue ?? []; // from another tab
      update();
    });
  } catch {}

  features.follow(update);

  // Runs before the page is drawn, so nothing of theirs is seen first.
  new MutationObserver(update).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src'],
  });
})();
