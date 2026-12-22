(() => {
  'use strict';

  const PREVIEW_SIZE = 300; // longest side of the enlarged sticker, in px
  const PADDING = 8; // keep in sync with content.css
  const POPUP_SIZE = 720; // longest side of the sticker in the click popup, in px
  const HOVER_DELAY = 150; // ms
  const GAP = 12; // space between sticker, preview and screen edges

  // Epal is a single-page app, so the script loads on every page and the
  // address is checked at hover time.
  const LOBBY_PATH = /\/chill\/chatroom\//;
  // Stickers are <span class="inline-block ..."><img class="object-contain ...">
  // inside the message text. If Epal changes its markup, update this.
  const STICKER = 'span.inline-block > img.object-contain';

  const features = globalThis.epalextFeatures;
  let current = null; // sticker being hovered
  let timer = 0;
  let preview = null;

  // Hides the preview if the chat removes the sticker while it is showing.
  const observer = new MutationObserver(() => {
    if (current && !current.isConnected) hide();
  });

  function hide() {
    clearTimeout(timer);
    observer.disconnect();
    preview?.remove();
    preview = null;
    current = null;
  }

  function show(sticker) {
    if (!sticker.isConnected || !sticker.naturalWidth) return hide();

    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const longest = Math.min(PREVIEW_SIZE, vw - 2 * (GAP + PADDING), vh - 2 * (GAP + PADDING));
    const scale = longest / Math.max(sticker.naturalWidth, sticker.naturalHeight);
    const width = sticker.naturalWidth * scale + 2 * PADDING;
    const height = sticker.naturalHeight * scale + 2 * PADDING;

    // Prefer the right side, fall back to the left, then stay on screen.
    const r = sticker.getBoundingClientRect();
    let left = r.right + GAP;
    if (left + width > vw - GAP) left = r.left - GAP - width;
    left = Math.max(GAP, Math.min(left, vw - GAP - width));
    let top = r.top + r.height / 2 - height / 2;
    top = Math.max(GAP, Math.min(top, vh - GAP - height));

    preview = document.createElement('img');
    preview.id = 'epalext-sticker-preview';
    preview.alt = '';
    preview.src = sticker.currentSrc || sticker.src;
    Object.assign(preview.style, {
      width: `${width}px`,
      height: `${height}px`,
      left: `${left}px`,
      top: `${top}px`,
    });
    document.body.append(preview);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function stickerFrom(e) {
    return e.target instanceof Element && LOBBY_PATH.test(location.pathname)
      ? e.target.closest(STICKER)
      : null;
  }

  // A modal <dialog> sits above everything on the page and closes on Esc.
  function openPopup(sticker) {
    hide();
    if (!sticker.naturalWidth) return;

    const longest = Math.min(POPUP_SIZE, window.innerWidth * 0.85, window.innerHeight * 0.85);
    const scale = longest / Math.max(sticker.naturalWidth, sticker.naturalHeight);

    const dialog = document.createElement('dialog');
    dialog.id = 'epalext-sticker-popup';
    dialog.setAttribute('aria-label', 'Enlarged sticker');

    const img = document.createElement('img');
    img.alt = '';
    img.src = sticker.currentSrc || sticker.src;
    img.style.width = `${sticker.naturalWidth * scale}px`;
    img.style.height = `${sticker.naturalHeight * scale}px`;

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '\u2715';
    button.setAttribute('aria-label', 'Close');

    dialog.append(img, button);
    // The dialog covers the whole screen, so a click anywhere closes it.
    dialog.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    // Keep Esc and other keys from also triggering Epal's own shortcuts.
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
  }

  document.addEventListener('click', (e) => {
    const hit = features.isOn('zoomClick') && stickerFrom(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    openPopup(hit);
  }, true);

  document.addEventListener('pointerover', (e) => {
    const hit = stickerFrom(e);
    if (hit) hit.style.cursor = features.isOn('zoomClick') || features.isOn('zoomHover') ? 'zoom-in' : '';
    if (hit === current) return;
    hide();
    if (!hit || e.pointerType === 'touch' || !features.isOn('zoomHover')) return;
    current = hit;
    timer = setTimeout(show, HOVER_DELAY, hit);
  }, true);

  document.documentElement.addEventListener('pointerleave', hide);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('scroll', hide, { capture: true, passive: true });
  window.addEventListener('blur', hide);
  features.follow(hide);
})();
