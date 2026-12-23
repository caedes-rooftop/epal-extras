// The features that can be switched on and off, for the scripts on Epal's
// pages and for the window that the extension's button opens.
(() => {
  'use strict';

  const LIST = [
    { id: 'volume', group: 'Lobby', name: 'Volume per person', about: 'A slider in the profile of people on mic' },
    { id: 'zoomHover', group: 'Lobby', name: 'Enlarge stickers on hover', about: 'Point at a sticker in lobby chat' },
    { id: 'zoomClick', group: 'Lobby', name: 'Open stickers on click', about: 'Click a sticker in lobby chat' },
    { id: 'autoDraw', group: 'Draws and gifts', name: 'Auto-draw', about: 'Auto boxes in Lucky Draw that keep drawing' },
    { id: 'giftLobby', group: 'Draws and gifts', name: 'All in lobby', about: 'Gift a whole lobby from your Backpack' },
    { id: 'ignore', group: 'Ignoring people', name: 'Hide ignored people', about: 'Messages, posts and lists, only for you' },
    { id: 'ignoreMic', needs: 'ignore', group: 'Ignoring people', name: 'Cover them on mic', about: 'Blacks out picture, name and medals' },
    { id: 'ignoreVoice', needs: 'ignore', group: 'Ignoring people', name: 'Mute them on mic', about: 'Only for you; everyone else hears them' },
    { id: 'ignoreWallet', needs: 'ignore', group: 'Ignoring people', name: 'Cover their name in the wallet', about: 'Transactions stay, with a Show button' },
  ];

  // Only what is off is saved, so new features start out on.
  let off = null; // null until it is known: nothing runs before that
  const listeners = [];
  const isOn = (id) => {
    const { needs } = LIST.find((feature) => feature.id === id);
    return !!off && !off[id] && (!needs || isOn(needs));
  };
  const use = (value) => {
    off = value ?? {};
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        console.error('E-PAL Extras:', error); // the others still have to hear it
      }
    }
  };

  // The profile Epal opens when you click someone in a lobby. The window with
  // your messages has a Gift button as well, but also something to type in.
  const TYPING = 'textarea, input:not([type="range"], [type="checkbox"], [type="radio"]), [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
  globalThis.epalextIsProfile = (dialog) => !!dialog.querySelector('button[aria-label="Gift"]')
    && !dialog.querySelector(`[data-im-gift-scroll], [role="tablist"], ${TYPING}`);

  globalThis.epalextFeatures = {
    list: LIST,
    isOn,
    isChosen: (id) => !!off && !off[id],
    set(id, on) {
      const value = { ...off, [id]: !on };
      if (on) delete value[id];
      chrome.storage.local.set({ featuresOff: value });
    },
    // Runs `listener` now or once the choices are known, and after any change.
    follow(listener) {
      listeners.push(listener);
      if (off) listener();
    },
  };

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.featuresOff) use(changes.featuresOff.newValue);
    });
    chrome.storage.local.get('featuresOff', (saved) => use(saved?.featuresOff));
  } catch {
    use({});
  }
})();
