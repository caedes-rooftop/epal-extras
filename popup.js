(() => {
  'use strict';

  const features = globalThis.epalextFeatures;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  const inputs = new Map();
  let group = '';
  for (const { id, group: name, needs, name: title, about } of features.list) {
    const main = document.getElementById('features');
    if (name !== group) main.append(el('h2', { textContent: name }));
    group = name;
    const input = el('input', { type: 'checkbox', id });
    input.setAttribute('role', 'switch');
    input.addEventListener('change', () => features.set(id, input.checked));
    inputs.set(id, input);
    main.append(el('label', { className: needs ? 'sub' : '' }, el('span', {}, title, el('span', { className: 'about', textContent: about })), input));
  }
  features.follow(() => {
    for (const { id, needs } of features.list) {
      inputs.get(id).checked = features.isChosen(id);
      inputs.get(id).disabled = !!needs && !features.isOn(needs);
    }
    document.getElementById('pick').disabled = !features.isOn('ignore');
  });

  // --- Ignored people ---

  const same = (a, b) => (a.id || b.id ? a.id === b.id : a.name === b.name);

  function showPeople(people) {
    document.getElementById('count').textContent = people.length ? `(${people.length})` : '';
    document.getElementById('people').replaceChildren(...(people.length ? people.map((person) => {
      const button = el('button', { type: 'button', textContent: 'Stop ignoring' });
      button.addEventListener('click', () => {
        // Read again, as a page may have changed the list meanwhile.
        chrome.storage.local.get('ignored', ({ ignored = [] }) => {
          chrome.storage.local.set({ ignored: ignored.filter((p) => !same(p, person)) });
        });
      });
      return el('li', {}, person.avatar ? el('img', { src: person.avatar, alt: '' }) : '', el('span', { textContent: person.name || `Person ${person.id}` }), button);
    }) : [el('li', { className: 'none', textContent: 'You are not ignoring anyone.' })]));
  }

  // The page takes over from here: the next picture clicked there is ignored.
  document.getElementById('pick').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: 'pick' });
      window.close();
    } catch {
      document.getElementById('problem').textContent = 'Open E-PAL in this tab first. If it is open, refresh the page.';
    }
  });

  chrome.storage.local.get('ignored', (saved) => showPeople(saved?.ignored ?? []));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ignored) showPeople(changes.ignored.newValue ?? []);
  });
  document.getElementById('version').textContent = chrome.runtime.getManifest().version;
})();
