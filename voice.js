// Runs as part of Epal's own page (MAIN world), where the voices of a lobby
// are. Silences ignored people on this computer only; nothing is sent.
//
// Epal uses the Agora SDK, which plays everyone separately and keeps a list of
// voices with the user id that is also in the address of a profile picture.
// ignore.js sends the ids to silence as `epalext-voice` events on `document`,
// with a JSON list as `detail`.
(() => {
  'use strict';

  const CHECK = 200; // ms; people join and leave the mic all the time

  let ids = new Set();
  let timer = 0;
  const silenced = new Set(); // sound tracks switched off here, to switch on again

  function getVoices() {
    try {
      return [...(window.__ARTC__?.__TRACK_LIST__ ?? [])];
    } catch {
      return [];
    }
  }

  function update() {
    const wanted = new Set();
    for (const voice of getVoices()) {
      try {
        if (voice.trackMediaType !== 'audio' || !ids.has(String(voice.getUserId?.() ?? voice._userId))) continue;
        const track = voice.getMediaStreamTrack();
        if (track) wanted.add(track);
      } catch {} // one that is just closing
    }
    for (const track of silenced) {
      if (wanted.has(track)) continue;
      track.enabled = true;
      silenced.delete(track);
    }
    // Leaves the volume alone, so Epal's own volume control keeps working.
    for (const track of wanted) {
      if (!track.enabled && !silenced.has(track)) continue; // not ours to switch on later
      track.enabled = false;
      silenced.add(track);
    }
  }

  document.addEventListener('epalext-voice', (e) => {
    try {
      ids = new Set(JSON.parse(e.detail).map(String));
    } catch {
      return;
    }
    update();
    if (ids.size) timer ||= setInterval(update, CHECK);
    else {
      clearInterval(timer);
      timer = 0;
    }
  });
})();
