// Runs as part of Epal's own page (MAIN world), where the voices of a lobby
// are. Silences ignored people and changes how loud someone is, on this
// computer only; nothing is sent.
//
// Epal uses the Agora SDK, which plays everyone separately and keeps a list of
// voices with the user id that is also in the address of a profile picture.
// The other scripts send events on `document`, with JSON as `detail`:
// `epalext-voice` has a list of ids to silence, `epalext-volumes` an object
// with user id -> percent.
(() => {
  'use strict';

  const CHECK = 200; // ms; people join and leave the mic all the time

  let ids = new Set();
  let volumes = {};
  let timer = 0;
  const silenced = new Set(); // sound tracks switched off here, to switch on again

  // [user id, sound track] of everyone who can be heard.
  function getVoices() {
    const voices = [];
    try {
      for (const voice of window.__ARTC__?.__TRACK_LIST__ ?? []) {
        try {
          if (voice.trackMediaType !== 'audio') continue;
          const track = voice.getMediaStreamTrack();
          if (track) voices.push([String(voice.getUserId?.() ?? voice._userId), track]);
        } catch {} // one that is just closing
      }
    } catch {}
    return voices;
  }

  function silence(voices) {
    const wanted = new Set(voices.filter(([id]) => ids.has(id)).map(([, track]) => track));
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

  // --- Volume per person ---
  // Every voice has a player of its own, which is not in the page. Epal's volume
  // control sets the volume of each. What it sets is remembered, and the player
  // gets that times the volume chosen for the person. Epal still reads back
  // what it has set.

  const media = HTMLMediaElement.prototype;
  const volume = Object.getOwnPropertyDescriptor(media, 'volume');
  const source = Object.getOwnPropertyDescriptor(media, 'srcObject');
  const { play } = media;
  const chosen = new WeakMap(); // player -> the volume Epal has set
  const players = new Set(); // WeakRefs, so players that Epal is done with can go

  function adjust(player, voices) {
    const base = chosen.get(player);
    const stream = source.get.call(player);
    const sounds = stream instanceof MediaStream ? stream.getAudioTracks().map((track) => track.id) : [];
    const id = sounds.length ? voices.find(([, track]) => sounds.includes(track.id))?.[0] : null;
    const wanted = Math.min(1, base * ((volumes[id] ?? 100) / 100));
    if (Math.abs(volume.get.call(player) - wanted) > 0.0001) volume.set.call(player, wanted);
  }

  function notice(player) {
    if (chosen.has(player)) return;
    chosen.set(player, volume.get.call(player));
    players.add(new WeakRef(player));
  }

  function adjustAll(voices) {
    for (const ref of players) {
      const player = ref.deref();
      if (player) adjust(player, voices);
      else players.delete(ref);
    }
  }

  const hasVolumes = () => Object.keys(volumes).length > 0;

  if (volume?.set && source?.set) {
    Object.defineProperty(media, 'volume', {
      ...volume,
      get() {
        return chosen.get(this) ?? volume.get.call(this);
      },
      set(value) {
        volume.set.call(this, value); // also refuses what is not a volume
        if (!source.get.call(this) && !chosen.has(this)) return; // not a voice
        notice(this);
        chosen.set(this, volume.get.call(this));
        if (hasVolumes()) adjust(this, getVoices());
      },
    });
    Object.defineProperty(media, 'srcObject', {
      ...source,
      set(value) {
        source.set.call(this, value);
        if (!value) return;
        notice(this);
        if (hasVolumes()) adjust(this, getVoices());
      },
    });
    media.play = function (...args) {
      if (source.get.call(this)) notice(this);
      return play.apply(this, args);
    };
  }

  // --- Keeping up ---

  function update() {
    const voices = getVoices();
    silence(voices);
    adjustAll(voices);
    if (ids.size || hasVolumes()) timer ||= setInterval(update, CHECK);
    else {
      clearInterval(timer);
      timer = 0;
    }
  }

  function listen(type, use) {
    document.addEventListener(type, (e) => {
      try {
        use(JSON.parse(e.detail));
      } catch {
        return;
      }
      update();
    });
  }
  listen('epalext-voice', (list) => { ids = new Set(list.map(String)); });
  listen('epalext-volumes', (value) => { volumes = { ...value }; });
})();
