(() => {
  'use strict';

  const PANEL_ID = 'pet-lucky-draw-description';
  const STATUS_ID = 'epalext-autodraw-status';
  const TOGGLE_CLASS = 'epalext-autodraw-toggle';
  const TICK = 100; // ms between checks while auto-draw is running
  // Epal rejects a draw made within about 3s of the last accepted one. In a
  // timing test every gap of 3.65s or more worked and the longest rejected gap
  // was 3.34s. A rejected draw does not restart the wait.
  const DRAW_INTERVAL = 3700; // ms from one draw click to the next
  const INTERVAL_STEP = 500; // ms added for the rest of the run after a rejected draw
  const RETRY_DELAY = 2000; // ms before retrying; doubles with each rejection in a row
  const MAX_TRIES = 5; // attempts at one draw before giving up
  const RESULT_TIMEOUT = 10000; // treat the draw as rejected if the count has not dropped
  const SETTLE = 1000; // the result must stay unchanged this long to count as shown
  const SHOW_TIMEOUT = 15000; // carry on if the count dropped but no result is recognised
  const READY_TIMEOUT = 10000; // give up if the button stays disabled
  const PANEL_GRACE = 3000; // the panel may briefly disappear while it redraws

  // Only these two buttons can ever be clicked. The label must match exactly,
  // so if Epal changes the wording, auto-draw stops instead of guessing.
  const KINDS = {
    free: { label: 'Auto-draw all free draws', text: /^Draw for free \((\d+)(?:\+(\d+))?\)$/ },
    ev: { label: 'Auto-draw all ev draws', text: /^(\d+)ev to Draw\((\d+)\)$/ },
  };
  const ORDER = ['free', 'ev'];
  const ARMED_TEXT = 'Auto-draw is ready. Press the ticked button to start.';

  // Epal shows "Operation is too frequent, try again later" in a Sonner toast.
  // Only toast-like elements are checked, so chat messages with the same words
  // are ignored.
  const TOAST = '[data-sonner-toast], [data-sonner-toaster], [role="alert"], [role="status"], [class*="toast" i]';
  const ERROR_TEXT = /too (fast|quick|many|often|frequent)|frequent|slow down|rate limit|try again|please wait|busy|error|fail/i;
  const FLAGGED_TEXT = /\bbots?\b|automated|unusual|suspicious|captcha|verify/i;

  // Ticking a box only arms auto-draw. Pressing that draw button starts it:
  // the press is the first draw, and the rest follow.
  const armed = { free: false, ev: false };
  let running = null; // kind being auto-drawn
  let selfClick = false; // true while this script clicks a button
  let status = '';
  let evPrice = null; // price when the run started
  let pending = null; // { kind, before, balance, since } while waiting for a draw to finish
  let interval = DRAW_INTERVAL; // current spacing, longer once a draw was rejected
  let clickedAt = 0; // time of the last draw click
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
    for (const input of document.querySelectorAll(`.${TOGGLE_CLASS} input`)) {
      input.checked = armed[input.value];
      input.parentElement.toggleAttribute('data-running', running === input.value);
    }
    const p = document.getElementById(STATUS_ID);
    if (p && p.textContent !== status) p.textContent = status;
  }

  function setStatus(text) {
    status = text;
    render();
  }

  const drawnText = () => `${drawn} draw${drawn === 1 ? '' : 's'} done.`;

  function stop(kind, reason) {
    armed[kind] = false;
    running = null;
    setStatus(`${reason} ${drawnText()}`);
  }

  function reset() {
    clearInterval(timer);
    timer = 0;
    pending = null;
    running = null;
    armed.free = armed.ev = false;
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

  function rejected(panel, button, now) {
    const { kind, balance } = pending;
    const why = siteError ? `Epal says: "${siteError}".` : 'The number of draws left did not change.';
    pending = null;
    if (kind === 'ev' && evBalance(panel) !== balance) {
      stop(kind, 'Stopped: ev changed but the number of draws left did not.');
    } else if (!button || ++tries >= MAX_TRIES) {
      stop(kind, `Stopped. ${why}`);
    } else if (running === kind) {
      const delay = RETRY_DELAY * 2 ** (tries - 1);
      interval += INTERVAL_STEP;
      nextAt = now + delay;
      setStatus(`${why} Trying again in ${Math.ceil(delay / 1000)}s. ${drawnText()}`);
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
        if (siteError) interval += INTERVAL_STEP;
        nextAt = clickedAt + interval;
        setStatus(running === kind
          ? `${drawnText()} Untick to stop.`
          : `Auto-draw off. ${drawnText()}`);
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

    const kind = running;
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
    clickedAt = now;
    setStatus(`Drawing... ${drawnText()}`);
    selfClick = true;
    button.el.click();
    selfClick = false;
  }

  function onToggle(kind, checked) {
    armed[kind] = checked;
    if (!checked && running === kind) {
      running = null;
      setStatus(`Auto-draw off. ${drawnText()}`);
    } else if (!running && !pending) {
      setStatus(armed.free || armed.ev ? ARMED_TEXT : '');
    }
  }

  // Runs before Epal handles the click.
  function onClick(e) {
    if (selfClick) return;
    const panel = getPanel();
    const el = e.target.closest?.('button');
    if (!panel || !el || !panel.contains(el)) return;
    const kind = ORDER.find((k) => findButton(panel, k)?.el === el);
    if (!kind) return;

    if (running || pending) {
      // An extra draw now would be too quick for Epal.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!armed[kind]) return;

    const now = Date.now();
    const button = findButton(panel, kind);
    running = kind;
    drawn = 0;
    tries = 0;
    interval = DRAW_INTERVAL;
    clickedAt = now;
    evPrice = null;
    notReadySince = 0;
    siteError = '';
    panelSeen = now;
    pending = { kind, before: button.left, balance: evBalance(panel), since: now };
    if (kind === 'ev') evPrice = button.price;
    setStatus('Drawing... Untick the box to stop.');
    timer ||= setInterval(tick, TICK);
  }

  // The toggles sit on top of Epal's buttons instead of inside them, because a
  // checkbox inside a button does not get clicks reliably in every browser.
  function placeToggles() {
    const panel = getPanel();
    if (!panel) return;
    let group = null;
    for (const kind of ORDER) {
      const button = findButton(panel, kind);
      if (!button) {
        panel.querySelector(`.${TOGGLE_CLASS} input[value="${kind}"]`)?.parentElement.remove();
        continue;
      }
      group = button.el.parentElement;

      let input = group.querySelector(`.${TOGGLE_CLASS} input[value="${kind}"]`);
      if (!input) {
        const label = document.createElement('label');
        label.className = TOGGLE_CLASS;
        label.title = `${KINDS[kind].label}: tick, then press the button to start`;
        input = document.createElement('input');
        input.type = 'checkbox';
        input.value = kind;
        input.checked = armed[kind];
        input.setAttribute('aria-label', label.title);
        input.addEventListener('change', () => onToggle(kind, input.checked));
        label.append(input, 'Auto');
        group.append(label);
      }
      const { style } = input.parentElement;
      const top = `${button.el.offsetTop}px`;
      const height = `${button.el.offsetHeight}px`;
      if (style.top !== top) style.top = top;
      if (style.height !== height) style.height = height;
      input.parentElement.hidden = button.left === 0;
    }
    if (group && !document.getElementById(STATUS_ID)) {
      const p = document.createElement('p');
      p.id = STATUS_ID;
      p.setAttribute('role', 'status');
      p.textContent = status;
      group.after(p);
    }
  }

  new MutationObserver((mutations) => {
    watchForErrors(mutations);
    placeToggles();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('click', onClick, true);
  window.addEventListener('resize', placeToggles);
  placeToggles();
})();
