(() => {
  'use strict';

  const PANEL_ID = 'pet-lucky-draw-description';
  const BOX_ID = 'epalext-autodraw';
  const TICK = 250; // ms between checks while auto-draw is running
  const PAUSE = 4000; // ms between one finished draw and the next; Epal rejects faster draws
  const MAX_PAUSE = 60000; // longest pause when backing off
  const MAX_TRIES = 5; // attempts at one draw; the pause doubles after each rejected one
  const RESULT_TIMEOUT = 10000; // treat the draw as rejected if the count has not dropped
  const SETTLE = 1000; // the result must stay unchanged this long to count as shown
  const SHOW_TIMEOUT = 15000; // carry on if the count dropped but no result is recognised
  const READY_TIMEOUT = 10000; // give up if the button stays disabled
  const PANEL_GRACE = 3000; // the panel may briefly disappear while it redraws

  // Only these two buttons can ever be clicked. The label must match exactly,
  // so if Epal changes the wording, auto-draw stops instead of guessing.
  const KINDS = {
    free: { label: 'Auto-draw free draws', text: /^Draw for free \((\d+)(?:\+(\d+))?\)$/ },
    ev: { label: 'Auto-draw ev draws', text: /^(\d+)ev to Draw\((\d+)\)$/ },
  };
  const ORDER = ['free', 'ev'];

  // Epal's error message is looked for only in toast-like elements, so chat
  // messages with the same words are ignored.
  const TOAST = '[role="alert"], [role="status"], [data-sonner-toast], [class*="toast" i]';
  const ERROR_TEXT = /too (fast|quick|many|often|frequent)|frequent|slow down|rate limit|try again|please wait|busy|error|fail/i;
  const FLAGGED_TEXT = /\bbots?\b|automated|unusual|suspicious|captcha|verify/i;

  const active = { free: false, ev: false };
  let status = '';
  let evPrice = null; // price when the run started
  let pending = null; // { kind, before, balance, since } while waiting for a draw to finish
  let pause = PAUSE; // current pause, longer once a draw was rejected
  let tries = 0; // rejected attempts in a row
  let siteError = ''; // error message Epal showed since the last click
  let nextAt = 0;
  let drawn = 0;
  let timer = 0;
  let panelSeen = 0;
  let notReadySince = 0;

  const getPanel = () => document.getElementById(PANEL_ID);

  function findButton(panel, kind) {
    for (const el of panel.querySelectorAll('button')) {
      if (el.querySelector('img[src*="lottery_buff"]')) continue;
      const m = el.textContent.trim().match(KINDS[kind].text);
      if (!m) continue;
      return kind === 'ev'
        ? { el, price: Number(m[1]), left: Number(m[2]) }
        : { el, price: 0, left: Number(m[1]) + Number(m[2] || 0) };
    }
    return null;
  }

  function evBalance(panel) {
    const text = panel.querySelector('img[src*="icon_ev"]')?.parentElement.textContent.trim();
    return /^[\d,]+$/.test(text || '') ? Number(text.replaceAll(',', '')) : null;
  }

  // True if something, such as a result popup, is on top of the button.
  function isCovered(el) {
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) {
      el.scrollIntoView({ block: 'nearest' });
      r = el.getBoundingClientRect();
    }
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !top || !el.contains(top);
  }

  function render() {
    const box = document.getElementById(BOX_ID);
    if (!box) return;
    for (const kind of ORDER) {
      box.querySelector(`input[value="${kind}"]`).checked = active[kind];
    }
    const p = box.querySelector('p');
    if (p.textContent !== status) p.textContent = status;
  }

  function setStatus(text) {
    status = text;
    render();
  }

  const drawnText = () => `${drawn} draw${drawn === 1 ? '' : 's'} done.`;

  function stop(kind, reason) {
    active[kind] = false;
    setStatus(`${reason} ${drawnText()}`);
  }

  function reset() {
    clearInterval(timer);
    timer = 0;
    pending = null;
    active.free = active.ev = false;
    status = '';
    render();
  }

  // True once the prize area has shown the same result for SETTLE ms.
  function resultShown(panel, now) {
    const stage = panel.querySelector('[data-testid="pet-lottery-prize-stage"]');
    const html = stage?.querySelector('img[src*="/prize/"]') ? stage.innerHTML : '';
    if (html !== pending.html) {
      pending.html = html;
      pending.htmlSince = now;
    }
    return html !== '' && now - pending.htmlSince >= SETTLE;
  }

  function slowDown(now) {
    pause = Math.min(pause * 2, MAX_PAUSE);
    nextAt = now + pause;
  }

  function rejected(panel, button, now) {
    const { kind, balance } = pending;
    const why = siteError ? `Epal says: "${siteError}".` : 'The number of draws left did not change.';
    pending = null;
    if (kind === 'ev' && evBalance(panel) !== balance) {
      stop(kind, 'Stopped: ev changed but the number of draws left did not.');
    } else if (!button || ++tries >= MAX_TRIES) {
      stop(kind, `Stopped. ${why}`);
    } else if (active[kind]) {
      slowDown(now);
      setStatus(`${why} Trying again in ${pause / 1000}s. ${drawnText()}`);
    }
  }

  function watchForErrors(mutations) {
    if (!pending) return;
    for (const { addedNodes } of mutations) {
      for (const node of addedNodes) {
        const el = node instanceof Element ? node : node.parentElement;
        if (!el || el.closest(`#${PANEL_ID}`)) continue;
        const toast = el.closest(TOAST) || el.querySelector(TOAST);
        const text = toast?.textContent.trim().slice(0, 120);
        if (text && (ERROR_TEXT.test(text) || FLAGGED_TEXT.test(text))) siteError = text;
      }
    }
  }

  function tick() {
    const now = Date.now();
    const panel = getPanel();
    if (!panel) {
      if (now - panelSeen > PANEL_GRACE) reset();
      return;
    }
    panelSeen = now;

    if (pending && FLAGGED_TEXT.test(siteError)) {
      reset();
      setStatus(`Stopped. Epal says: "${siteError}".`);
      return;
    }

    if (pending) {
      const { kind, before } = pending;
      const button = findButton(panel, kind);
      if (button ? button.left < before : before === 1) {
        pending.droppedAt ||= now;
        if (!resultShown(panel, now) && now - pending.droppedAt < SHOW_TIMEOUT) return;
        pending = null;
        drawn++;
        tries = 0;
        if (siteError) slowDown(now);
        else nextAt = now + pause;
        setStatus(`${drawnText()}${active[kind] ? ` Next in ${pause / 1000}s.` : ''}`);
      } else if (siteError) {
        rejected(panel, button, now);
      } else if (button && isCovered(button.el)) {
        pending.since = now;
        setStatus('Close the popup to continue.');
      } else if (now - pending.since > RESULT_TIMEOUT) {
        rejected(panel, button, now);
      }
      return;
    }

    const kind = ORDER.find((k) => active[k]);
    if (!kind) {
      clearInterval(timer);
      timer = 0;
      return;
    }

    const button = findButton(panel, kind);
    if (!button) return stop(kind, 'Stopped: draw button not found.');
    if (button.left === 0) return stop(kind, 'No draws left.');
    if (kind === 'ev') {
      evPrice ??= button.price;
      if (button.price !== evPrice) return stop(kind, 'Stopped: the ev price changed.');
      const balance = evBalance(panel);
      if (balance !== null && balance < button.price) return stop(kind, 'Not enough ev.');
    }
    if (now < nextAt) return;

    if (button.el.disabled || button.el.dataset.loading === 'true') {
      notReadySince ||= now;
      if (now - notReadySince > READY_TIMEOUT) {
        notReadySince = 0;
        stop(kind, 'Stopped: the draw button is disabled.');
      }
      return;
    }
    notReadySince = 0;
    if (isCovered(button.el)) return setStatus('Close the popup to continue.');

    pending = { kind, before: button.left, balance: evBalance(panel), since: now };
    siteError = '';
    setStatus(`Drawing... ${drawnText()}`);
    button.el.click();
  }

  function onToggle(kind, checked) {
    if (checked && !active.free && !active.ev) {
      drawn = 0;
      pause = PAUSE;
    }
    tries = 0;
    active[kind] = checked;
    if (kind === 'ev') evPrice = null;
    notReadySince = 0;
    if (checked) {
      panelSeen = Date.now();
      timer ||= setInterval(tick, TICK);
    } else if (!active.free && !active.ev) {
      setStatus(`Auto-draw off. ${drawnText()}`);
    }
  }

  function addBox() {
    const panel = getPanel();
    if (!panel || document.getElementById(BOX_ID)) return;
    const button = findButton(panel, 'free') || findButton(panel, 'ev');
    if (!button) return;

    const box = document.createElement('div');
    box.id = BOX_ID;
    for (const kind of ORDER) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = kind;
      input.addEventListener('change', () => onToggle(kind, input.checked));
      label.append(input, KINDS[kind].label);
      box.append(label);
    }
    const p = document.createElement('p');
    p.setAttribute('role', 'status');
    box.append(p);
    button.el.parentElement.after(box);
    render();
  }

  new MutationObserver((mutations) => {
    watchForErrors(mutations);
    addBox();
  }).observe(document.body, { childList: true, subtree: true });
  addBox();
})();
