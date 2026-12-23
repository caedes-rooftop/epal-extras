// How loud someone on mic is, only for you: a slider in the profile Epal opens
// when you click them in a lobby. voice.js does the rest, as it can reach the
// voices.
(() => {
  'use strict';

  const LOBBY_PATH = /\/chill\/chatroom\//;
  const ALBUM = /\/album\/(\d+)\//; // the user id in an avatar's address
  const MAX = 200; // percent of the volume set in Epal
  const SAVE_DELAY = 300; // ms after the last move of the slider

  const features = globalThis.epalextFeatures;
  const isOn = () => features.isOn('volume');
  let volumes = {}; // user id -> percent, for everyone who is not at 100
  let saveTimer = 0;

  const albumOf = (img) => img.getAttribute('src')?.match(ALBUM)?.[1] ?? null;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  let sent = '{}';
  function send() {
    const value = JSON.stringify(isOn() ? volumes : {});
    if (value === sent) return;
    sent = value;
    document.dispatchEvent(new CustomEvent('epalext-volumes', { detail: value }));
  }

  function setVolume(id, percent) {
    volumes = { ...volumes, [id]: percent };
    if (percent === 100) delete volumes[id];
    send();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      try {
        chrome.storage.local.set({ volumes });
      } catch {} // the extension was updated; this tab still works until reloaded
    }, SAVE_DELAY);
  }

  function isOnMic(id) {
    const stage = document.querySelector('[data-voice-room-stage]');
    return !!stage && [...stage.querySelectorAll(`img[src*="/album/${id}/"]`)].some((img) => !img.closest('[data-voice-room-stage-header]'));
  }

  function makeRow() {
    const slider = el('input', { type: 'range', min: 0, max: MAX, step: 5 });
    const value = el('span', { className: 'value' });
    const reset = el('button', { type: 'button', textContent: 'Reset' });
    const row = el('div', { className: 'epalext-volume' }, el('span', { textContent: 'Volume' }), slider, value, reset);
    slider.setAttribute('aria-label', 'Volume of this person, only for you');
    slider.addEventListener('input', () => {
      setVolume(row.dataset.id, Number(slider.value));
      show(row);
    });
    reset.addEventListener('click', () => {
      setVolume(row.dataset.id, 100);
      show(row);
    });
    // The arrow keys move the slider and nothing of Epal's.
    row.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });
    return row;
  }

  function show(row) {
    const percent = volumes[row.dataset.id] ?? 100;
    const [slider, value, reset] = [row.querySelector('input'), row.querySelector('.value'), row.querySelector('button')];
    if (Number(slider.value) !== percent) slider.value = percent;
    const text = percent ? `${percent}%` : 'Muted';
    if (value.textContent !== text) value.textContent = text;
    if (reset.disabled !== (percent === 100)) reset.disabled = percent === 100;
  }

  function placeRows() {
    if (document.documentElement.hasAttribute('data-epalext-gifting')) return;
    const wanted = new Set();
    for (const dialog of isOn() && LOBBY_PATH.test(location.pathname) ? document.querySelectorAll('[role="dialog"]') : []) {
      if (!dialog.querySelector('button[aria-label="Gift"]') || dialog.querySelector('[data-im-gift-scroll]')) continue;
      const id = [...dialog.querySelectorAll('img')].map(albumOf).find(Boolean);
      if (!id || !isOnMic(id)) continue;
      // Someone who is muted because you ignore them has no use for it.
      if (features.isOn('ignoreVoice') && globalThis.epalextIgnored?.({ id })) continue;
      let row = dialog.querySelector('.epalext-volume');
      if (!row) {
        row = makeRow();
        const links = dialog.querySelector('.epalext-ignore');
        if (links) links.before(row);
        else dialog.append(row);
      }
      if (row.dataset.id !== id) row.dataset.id = id; // Epal may reuse the window
      show(row);
      wanted.add(row);
    }
    for (const row of document.querySelectorAll('.epalext-volume')) if (!wanted.has(row)) row.remove();
  }

  function update() {
    send();
    placeRows();
  }

  try {
    chrome.storage.local.get('volumes', (saved) => {
      volumes = saved?.volumes ?? {};
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || saveTimer) return;
      if (changes.volumes) volumes = changes.volumes.newValue ?? {}; // from another tab
      if (changes.volumes || changes.ignored) update();
    });
  } catch {}
  features.follow(update);
  new MutationObserver(placeRows).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['src'],
  });
})();
