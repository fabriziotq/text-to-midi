// text to midi: logic that does not touch the DOM, so tests can exercise it against Luna.MockEngine.
//
// Everything here takes SDK objects (a Luna.Session, a Luna.Track) and returns plain data or
// performs an engine action. main.js turns the data into DOM. Keep it that way and the tests
// stay fast and LUNA-free.

const AddOnLogic = {
  /** Text for the transport counter. */
  locationText(transport) {
    return Luna.formatBarBeat(transport.location.value?.bar_beat);
  },

  /** One row of the track list. */
  trackRow(track) {
    return {
      id: track.id,
      name: track.name.value ?? track.id,
      gain: track.gain.display.value ?? '',
      muted: track.mute.on,
      soloed: track.solo.on,
    };
  },

  /** Rows for every user-visible track, in LUNA's order. */
  rows(session) {
    return session.visibleTracks.map((t) => AddOnLogic.trackRow(t));
  },

  /** Example action: mute every track except one, as a single undo step. */
  muteAllExcept(session, shouldMute = true) {
    session.tracks.forEach(async (t) => {
      if (t.mute.on !== shouldMute) await t.mute.real.set(shouldMute);
    });
  },

  /**
   * Parses a chord progression string into a list of chord events.
   * @param {string} progression - The progression string (e.g., "Cm - Fm7 - G7")
   * @param {number} defaultDuration - The duration of each chord in beats (default 4)
   * @param {number} baseOctave - The base octave for the chords (default 3)
   * @returns {Array<{chord: string, start: number, duration: number, notes: Array<{pitch: number, time: number}>}>}
   */
  parseProgression(progression, defaultDuration = 4, baseOctave = 3) {
    if (typeof progression !== 'string') throw new TypeError('Progression must be text.');
    if (!Number.isFinite(defaultDuration) || defaultDuration <= 0) throw new RangeError('Duration must be greater than zero.');
    if (!Number.isInteger(baseOctave) || baseOctave < 0 || baseOctave > 10) throw new RangeError('Base octave must be an integer from 0 to 10.');

    const naturalPitchClass = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const spanishRoots = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };
    const intervals = { major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] };
    const normalizedProgression = progression.replace(/[♯]/g, '#').replace(/[♭]/g, 'b').replace(/[×]/g, '##');
    const segments = normalizedProgression.split(/[,.\-–—−]+/).map((part) => part.trim()).filter(Boolean);
    const results = [];
    let currentPosition = 0;

    const parseRoot = (source) => {
      const match = source.trim().match(/^([A-Ga-g])((?:#{1,2}|b{1,2})?)$/);
      if (!match) throw new Error(`Unrecognized note: “${source}”.`);
      const natural = naturalPitchClass[match[1].toUpperCase()];
      const accidental = match[2];
      const alteration = accidental.startsWith('#') ? accidental.length : accidental.startsWith('b') ? -accidental.length : 0;
      return (natural + alteration + 12) % 12;
    };

    const parseChord = (source) => {
      const pieces = source.split('/').map((piece) => piece.trim());
      if (pieces.length > 2 || pieces.some((piece) => !piece)) throw new Error(`Invalid slash chord: “${source}”.`);
      const chordText = pieces[0];
      const bass = pieces.length === 2 ? parseRoot(pieces[1]) : undefined;
      const text = chordText.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
      const lower = text.toLowerCase().replace(/\s+/g, ' ');
      let rootText, qualityText;
      const fullSpanish = lower.match(/^(do|re|mi|fa|sol|la|si)( sostenido| bemol)?(?:\s+(mayor|menor|disminuido|7|maj7|m7))?$/);
      const compactSpanish = lower.match(/^(do|re|mi|fa|sol|la|si)(s|b)?(maj7|m7|dim|7|m)?$/);
      if (fullSpanish) {
        const root = spanishRoots[fullSpanish[1]];
        rootText = root + (fullSpanish[2] === ' sostenido' ? '#' : fullSpanish[2] === ' bemol' ? 'b' : '');
        const q = fullSpanish[3];
        qualityText = q === 'mayor' || !q ? 'major' : q === 'menor' ? 'minor' : q === 'disminuido' ? 'diminished' : q;
      } else if (compactSpanish) {
        const base = compactSpanish[1];
        const accidental = compactSpanish[2] === 's' ? '#' : compactSpanish[2] === 'b' ? 'b' : '';
        rootText = spanishRoots[base] + accidental;
        const q = compactSpanish[3];
        qualityText = q === 'm' ? 'minor' : q === 'dim' ? 'diminished' : q ?? 'major';
      } else {
        const english = text.match(/^([A-Ga-g])((?:#{1,2}|b{1,2})?)(maj7|m7|dim|°|m|min|7)?$/);
        if (!english) throw new Error(`Unrecognized chord: “${source}”.`);
        rootText = english[1].toUpperCase() + english[2];
        const q = (english[3] ?? '').toLowerCase();
        qualityText = q === 'm' || q === 'min' || q === 'm7' ? (q === 'm7' ? 'm7' : 'minor') : q === 'dim' || q === '°' ? 'diminished' : q || 'major';
      }
      const root = parseRoot(rootText);
      const shape = intervals[qualityText];
      if (!shape) throw new Error(`Unsupported chord quality in “${source}”.`);
      const classes = shape.map((offset) => (root + offset) % 12);
      if (bass === undefined) return { root, intervals: shape };
      const rotated = [bass, ...classes.filter((note) => note !== bass).sort((a, b) => ((a - bass + 12) % 12) - ((b - bass + 12) % 12))];
      return { root: 0, intervals: rotated.map((note) => (note - bass + 12) % 12), bass };
    };

    for (const segment of segments) {
      const { root, intervals: shape, bass } = parseChord(segment);
      const start = currentPosition;
      results.push({
        chord: segment,
        start,
        duration: defaultDuration,
        notes: shape.map((offset) => ({ pitch: (baseOctave + 1) * 12 + (bass ?? root) + offset, time: start })),
      });
      currentPosition += defaultDuration;
    }
    return results;
  },

  /** Parse Roman numeral degrees against a selected major or minor tonic. */
  parseDegrees(progression, tonic = 'C', keyMode = 'minor', defaultDuration = 4, baseOctave = 3) {
    if (!['major', 'minor'].includes(keyMode)) throw new Error('Key mode must be major or minor.');
    if (!Number.isFinite(defaultDuration) || defaultDuration <= 0) throw new RangeError('Duration must be greater than zero.');
    if (!Number.isInteger(baseOctave) || baseOctave < 0 || baseOctave > 10) throw new RangeError('Base octave must be an integer from 0 to 10.');
    const pitchClasses = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
    const tonicPc = pitchClasses[tonic];
    if (tonicPc === undefined) throw new Error(`Unsupported key tonic: “${tonic}”.`);
    if (typeof progression !== 'string') throw new TypeError('Progression must be text.');
    const segments = progression.split(/[,\.\-–—−]+/).map((part) => part.trim()).filter(Boolean);
    const scale = keyMode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
    let currentPosition = 0;
    return segments.map((segment) => {
      const words = { primero: 1, primera: 1, segundo: 2, segunda: 2, tercero: 3, tercera: 3, cuarto: 4, cuarta: 4, quinto: 5, quinta: 5, sexto: 6, sexta: 6, septimo: 7, septima: 7 };
      const normalized = segment.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const colloquial = normalized.match(/^(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta|sexto|sexta|septimo|septima)(?:\s+(mayor|menor|disminuido|disminuida|dim))?(?:\s+(6|primera inversion))?$/);
      const roman = segment.match(/^(VII|III|II|IV|VI|V|I|vii|iii|ii|iv|vi|v|i)(6|°|dim)?$/);
      if (!roman && !colloquial) throw new Error(`Unrecognized degree: “${segment}”. Use Roman numerals (iv, V6) or Spanish names (cuarto mayor, segundo).`);
      const romanNumeral = roman?.[1];
      const degree = roman
        ? ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'].indexOf(romanNumeral.toUpperCase())
        : words[colloquial[1]] - 1;
      const romanUpper = roman && romanNumeral === romanNumeral.toUpperCase();
      const explicitQuality = colloquial?.[2];
      const diminished = roman?.[2] === '°' || roman?.[2] === 'dim' || ['disminuido', 'disminuida', 'dim'].includes(explicitQuality);
      const root = (tonicPc + scale[degree]) % 12;
      // Roman case is a conventional quality hint, but the selected scale defines
      // the default diatonic triad. In minor, uppercase V is the harmonic-minor
      // dominant (major); explicit °/dim always requests a diminished triad.
      const diatonicQuality = keyMode === 'major'
        ? ['major', 'minor', 'minor', 'major', 'major', 'minor', 'diminished'][degree]
        : ['minor', 'diminished', 'major', 'minor', 'minor', 'major', 'major'][degree];
      // Roman case follows standard chord-symbol convention (upper = major,
      // lower = minor); °/dim marks diminished. Bare Spanish ordinals use the
      // diatonic quality, with an optional explicit mayor/menor override.
      const quality = diminished ? 'diminished'
        : roman ? (romanUpper ? 'major' : 'minor')
          : explicitQuality === 'mayor' ? 'major'
            : explicitQuality === 'menor' ? 'minor' : diatonicQuality;
      const shape = quality === 'diminished' ? [0, 3, 6] : quality === 'major' ? [0, 4, 7] : [0, 3, 7];
      const inversion = roman?.[2] === '6' || colloquial?.[3] !== undefined;
      const offsets = inversion ? [shape[1], shape[2], shape[0] + 12] : shape;
      const start = currentPosition;
      currentPosition += defaultDuration;
      return {
        chord: segment,
        start,
        duration: defaultDuration,
        notes: offsets.map((offset) => ({ pitch: (baseOctave + 1) * 12 + root + offset, time: start })),
      };
    });
  },

  /** Resize one chord and reflow every following chord without gaps. */
  resizeProgression(chords, index, duration) {
    if (!Number.isInteger(index) || index < 0 || index >= chords.length) throw new RangeError('Chord index is out of range.');
    if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Duration must be greater than zero.');
    let start = 0;
    return chords.map((chord, chordIndex) => {
      const nextDuration = chordIndex === index ? duration : chord.duration;
      const next = {
        ...chord,
        start,
        duration: nextDuration,
        notes: chord.notes.map((note) => ({ ...note, time: start })),
      };
      start += nextDuration;
      return next;
    });
  },

  /** Apply a global, tempo-aware piano strum with small timing and velocity variation. */
  strumProgression(chords, { enabled = false, amountMs = 0, direction = 'up', bpm = 120 } = {}) {
    if (!Number.isFinite(amountMs) || amountMs < 0) throw new RangeError('Strum amount must be zero or greater.');
    if (!Number.isFinite(bpm) || bpm <= 0) throw new RangeError('Tempo must be greater than zero.');
    if (direction !== 'up' && direction !== 'down') throw new Error('Strum direction must be up or down.');
    return chords.map((chord) => {
      const sorted = [...chord.notes].sort((a, b) => a.pitch - b.pitch);
      const rank = new Map(sorted.map((note, index) => [note, index]));
      return {
        ...chord,
        notes: chord.notes.map((note) => {
          const step = sorted.length < 2 ? 0 : rank.get(note) / (sorted.length - 1);
          const progress = direction === 'up' ? step : 1 - step;
          const strumMs = enabled ? amountMs * progress : 0;
          // A stable, tiny per-note deviation gives each attack a little variation without
          // making the preview jump every time it is redrawn.
          const seed = (Math.round(chord.start * 1000) + note.pitch * 31 + rank.get(note) * 17) % 7;
          const jitterMs = enabled && sorted.length > 1 ? (seed - 3) * 0.65 : 0;
          const timingMs = Math.max(0, strumMs + jitterMs);
          const velocityJitter = (seed % 5) - 2;
          const velocity = Math.max(62, Math.min(110, Math.round(96 + (0.5 - step) * 10 + (enabled ? velocityJitter : 0))));
          return {
            ...note,
            time: chord.start + (timingMs * bpm / 60000),
            strumMs,
            timingJitterMs: jitterMs,
            velocity,
          };
        }),
      };
    });
  },

  /** Convert the beat-based preview into session-tick notes for Playlist.createNotes. */
  notesForClip(chords, startTick, ticksPerBeat) {
    if (!Number.isFinite(startTick) || !Number.isFinite(ticksPerBeat) || ticksPerBeat <= 0) throw new RangeError('Invalid MIDI timeline.');
    return chords.flatMap((chord) => chord.notes.map((note) => {
      const start = startTick + Math.round(note.time * ticksPerBeat);
      return {
        pitch: note.pitch,
        startTick: start,
        stopTick: startTick + Math.round((note.time + (note.lengthBeats ?? chord.start + chord.duration - note.time)) * ticksPerBeat),
        velocity: note.velocity ?? 100,
      };
    }));
  },

  /** Map a progression to clip-relative ticks immediately after its last existing note. */
  notesForAppend(chords, existingNotes, ticksPerBeat) {
    if (!Number.isFinite(ticksPerBeat) || ticksPerBeat <= 0) throw new RangeError('Invalid MIDI timeline.');
    const appendAt = existingNotes.reduce((end, note) => Math.max(end, note.stopTick ?? 0), 0);
    return {
      appendAt,
      notes: chords.flatMap((chord) => chord.notes.map((note) => {
        const startTick = appendAt + Math.round(note.time * ticksPerBeat);
        return {
          pitch: note.pitch,
          tick: startTick,
          lengthTicks: Math.max(1, Math.round((note.lengthBeats ?? chord.start + chord.duration - note.time) * ticksPerBeat)),
          velocity: note.velocity ?? 100,
        };
      })),
    };
  },

  /** Return the counts and musical span shown before writing MIDI. */
  progressionSummary(chords, beatsPerBar) {
    if (!Number.isFinite(beatsPerBar) || beatsPerBar <= 0) throw new RangeError('Beats per bar must be greater than zero.');
    const beats = chords.reduce((total, chord) => total + chord.duration, 0);
    return { chords: chords.length, notes: chords.reduce((total, chord) => total + chord.notes.length, 0), beats, bars: beats / beatsPerBar };
  },

  /** Keep each chord's pitch classes while choosing the nearest practical voicing. */
  voiceLeadProgression(chords, mode = 'root') {
    if (!['root', 'close'].includes(mode)) throw new Error('Voicing must be root or close.');
    if (mode === 'root' || chords.length < 2) return chords.map((chord) => ({ ...chord, notes: chord.notes.map((note) => ({ ...note })) }));
    let previous = [...chords[0].notes].sort((a, b) => a.pitch - b.pitch).map((note) => note.pitch);
    return chords.map((chord, index) => {
      if (index === 0) return { ...chord, notes: chord.notes.map((note) => ({ ...note })) };
      const classes = [...new Set(chord.notes.map((note) => note.pitch % 12))];
      const low = Math.min(...previous) - 12;
      const high = Math.max(...previous) + 12;
      const choices = classes.map((pc) => {
        const pitches = [];
        for (let pitch = low; pitch <= high; pitch++) if (((pitch % 12) + 12) % 12 === pc) pitches.push(pitch);
        return pitches;
      });
      let best;
      let bestScore = Infinity;
      const choose = (voice, selected) => {
        if (voice === choices.length) {
          const ordered = [...selected].sort((a, b) => a - b);
          const movement = ordered.reduce((sum, pitch, i) => sum + Math.abs(pitch - (previous[i] ?? previous.at(-1))), 0);
          if (movement < bestScore) { bestScore = movement; best = ordered; }
          return;
        }
        for (const pitch of choices[voice]) choose(voice + 1, [...selected, pitch]);
      };
      choose(0, []);
      const pitches = best ?? chord.notes.map((note) => note.pitch).sort((a, b) => a - b);
      const replacements = [...pitches];
      const notes = chord.notes.map((note) => {
        const indexInChord = replacements.findIndex((pitch) => pitch % 12 === note.pitch % 12);
        const [pitch] = replacements.splice(indexInChord, 1);
        return { ...note, pitch };
      });
      previous = [...pitches];
      return { ...chord, notes };
    });
  },

  /** Scale velocities and note lengths while preserving the chord layout. */
  applyDynamics(chords, { velocity = 100, articulation = 100 } = {}) {
    if (!Number.isFinite(velocity) || velocity < 50 || velocity > 150) throw new RangeError('Velocity scale must be from 50 to 150 percent.');
    if (!Number.isFinite(articulation) || articulation < 25 || articulation > 100) throw new RangeError('Articulation must be from 25 to 100 percent.');
    const velocityScale = velocity / 100;
    const gate = articulation / 100;
    return chords.map((chord) => ({
      ...chord,
      notes: chord.notes.map((note) => ({
        ...note,
        velocity: Math.max(1, Math.min(127, Math.round((note.velocity ?? 100) * velocityScale))),
        lengthBeats: Math.max(0.01, (chord.start + chord.duration - note.time) * gate),
      })),
    }));
  },

  saveFavorite(favorites, name, progression) {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('Enter a name for this progression.');
    if (!progression.trim()) throw new Error('Enter a progression before saving it.');
    if (favorites.some((favorite) => favorite.name.toLowerCase() === cleanName.toLowerCase())) throw new Error('A favorite with that name already exists.');
    return [...favorites, { name: cleanName, progression }];
  },

  renameFavorite(favorites, oldName, newName) {
    const cleanName = newName.trim();
    if (!cleanName) throw new Error('Enter a new favorite name.');
    if (favorites.some((favorite) => favorite.name.toLowerCase() === cleanName.toLowerCase() && favorite.name !== oldName)) throw new Error('A favorite with that name already exists.');
    if (!favorites.some((favorite) => favorite.name === oldName)) throw new Error('Favorite not found.');
    return favorites.map((favorite) => favorite.name === oldName ? { ...favorite, name: cleanName } : favorite);
  },

  deleteFavorite(favorites, name) {
    return favorites.filter((favorite) => favorite.name !== name);
  },
};

globalThis.AddOnLogic = AddOnLogic;
