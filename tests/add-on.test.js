// Runs against Luna.MockEngine: no LUNA needed. `npm test`.
import { beforeAll, describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna; // logic.js is a classic script that reads the Luna global
await import('../logic.js');
const logic = globalThis.AddOnLogic;

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: ['Vocal', 'Bass', 'Drums'] });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await Promise.all(session.tracks.items.map((t) => t.loadStrip()));
  return { engine, luna, session };
}

describe('text to midi', () => {
  it('parses English and Spanish chord progressions with the supported separators', () => {
    const chords = logic.parseProgression('C, G - Am. Bdim, do mayor - la menor - si bemol disminuido');
    expect(chords.map((chord) => chord.notes.map((note) => note.pitch % 12))).toEqual([
      [0, 4, 7], [7, 11, 2], [9, 0, 4], [11, 2, 5], [0, 4, 7], [9, 0, 4], [10, 1, 4],
    ]);
    expect(chords.map((chord) => chord.start)).toEqual([0, 4, 8, 12, 16, 20, 24]);
  });

  it('parses copied Unicode notation with en dashes, double sharps and slash basses', () => {
    const chords = logic.parseProgression('C♯m – G♯m – D♯/F× – G♯m – C♯m – G♯m – D♯');
    expect(chords).toHaveLength(7);
    expect(chords.map((chord) => chord.notes.map((note) => note.pitch % 12))).toEqual([
      [1, 4, 8], [8, 11, 3], [7, 10, 3], [8, 11, 3], [1, 4, 8], [8, 11, 3], [3, 7, 10],
    ]);
    expect(chords.map((chord) => chord.start)).toEqual([0, 4, 8, 12, 16, 20, 24]);
  });

  it('defaults short Spanish roots to major and supports compact minor/diminished forms', () => {
    expect(logic.parseProgression('do, lam, sibdim').map((chord) => chord.notes.map((note) => note.pitch % 12))).toEqual([
      [0, 4, 7], [9, 0, 4], [10, 1, 4],
    ]);
  });

  it('parses Roman numeral degrees in the selected key, including first inversion', () => {
    const chords = logic.parseDegrees('v – i – V6 – i – iv – i – V', 'C', 'minor');
    expect(chords).toHaveLength(7);
    expect(chords.map((chord) => chord.notes.map((note) => note.pitch % 12))).toEqual([
      [7, 10, 2], [0, 3, 7], [11, 2, 7], [0, 3, 7], [5, 8, 0], [0, 3, 7], [7, 11, 2],
    ]);
    expect(chords[2].notes[0].pitch % 12).toBe(11);
    expect(chords.map((chord) => chord.start)).toEqual([0, 4, 8, 12, 16, 20, 24]);
  });

  it('resolves degree roots against a major key and rejects invalid notation', () => {
    const chords = logic.parseDegrees('I – IV – V', 'D', 'major');
    expect(chords.map((chord) => chord.notes.map((note) => note.pitch % 12))).toEqual([
      [2, 6, 9], [7, 11, 2], [9, 1, 4],
    ]);
    expect(() => logic.parseDegrees('VIII', 'C', 'minor')).toThrow(/Unrecognized degree/);
    expect(() => logic.parseDegrees('i', 'H', 'minor')).toThrow(/tonic/);
  });

  it('applies Roman case and diminished marks, and parses Spanish ordinal degrees', () => {
    const pcs = (text, mode = 'major') => logic.parseDegrees(text, 'C', mode).map((chord) => chord.notes.map((note) => note.pitch % 12));
    expect(pcs('I – ii – iii – IV – V – vi – vii°')).toEqual([
      [0, 4, 7], [2, 5, 9], [4, 7, 11], [5, 9, 0], [7, 11, 2], [9, 0, 4], [11, 2, 5],
    ]);
    expect(pcs('i – ii° – III – iv – v – VI – VII', 'minor')).toEqual([
      [0, 3, 7], [2, 5, 8], [3, 7, 10], [5, 8, 0], [7, 10, 2], [8, 0, 3], [10, 2, 5],
    ]);
    expect(pcs('V', 'minor')).toEqual([[7, 11, 2]]);
    expect(pcs('v', 'minor')).toEqual([[7, 10, 2]]);
    expect(pcs('primero – segundo – tercero – cuarto – quinto – sexto – septimo')).toEqual([
      [0, 4, 7], [2, 5, 9], [4, 7, 11], [5, 9, 0], [7, 11, 2], [9, 0, 4], [11, 2, 5],
    ]);
    expect(pcs('cuarto mayor – cuarto menor')).toEqual([[5, 9, 0], [5, 8, 0]]);
    expect(pcs('cuarto mayor – cuarto menor', 'minor')).toEqual([[5, 9, 0], [5, 8, 0]]);
  });

  it('rejects unknown chords and invalid duration or octave values', () => {
    expect(() => logic.parseProgression('H')).toThrow(/Unrecognized chord/);
    expect(() => logic.parseProgression('C', 0)).toThrow(/Duration/);
    expect(() => logic.parseProgression('C', 4, 11)).toThrow(/octave/);
  });

  it('resizes a chord and shifts following chords while keeping them contiguous', () => {
    const chords = logic.parseProgression('C, G, Am');
    const resized = logic.resizeProgression(chords, 0, 8);
    expect(resized.map(({ start, duration }) => [start, duration])).toEqual([[0, 8], [8, 4], [12, 4]]);
    expect(resized[1].notes.every((note) => note.time === 8)).toBe(true);
    expect(resized[2].notes.every((note) => note.time === 12)).toBe(true);
  });

  it('strums globally in the chosen direction and stays block-chord by default', () => {
    const chords = logic.parseProgression('C');
    const block = logic.strumProgression(chords);
    expect(block[0].notes.map((note) => note.time)).toEqual([0, 0, 0]);
    const up = logic.strumProgression(chords, { enabled: true, amountMs: 60, direction: 'up', bpm: 120 });
    expect(up[0].notes.map((note) => note.strumMs)).toEqual([0, 30, 60]);
    const down = logic.strumProgression(chords, { enabled: true, amountMs: 60, direction: 'down', bpm: 120 });
    expect(down[0].notes.map((note) => note.strumMs)).toEqual([60, 30, 0]);
    expect(up[0].notes.map((note) => note.velocity)).toEqual([103, 94, 92]);
    expect(up[0].notes.every((note) => Math.abs(note.timingJitterMs) <= 1.95)).toBe(true);
  });

  it('converts preview notes into session ticks starting at the cursor', () => {
    const chords = logic.parseProgression('C, Am');
    const notes = logic.notesForClip(chords, 1000, 96);
    expect(notes.map(({ pitch, startTick, stopTick }) => [pitch % 12, startTick, stopTick])).toEqual([
      [0, 1000, 1384], [4, 1000, 1384], [7, 1000, 1384],
      [9, 1384, 1768], [0, 1384, 1768], [4, 1384, 1768],
    ]);
    expect(notes.every((note) => note.velocity === 100)).toBe(true);
  });

  it('summarizes chord count, note count and total musical duration before applying', () => {
    const summary = logic.progressionSummary(logic.parseProgression('C - Am - G7'), 4);
    expect(summary).toEqual({ chords: 3, notes: 10, beats: 12, bars: 3 });
  });

  it('places appended notes after the final existing MIDI note', () => {
    const chords = logic.parseProgression('C, Am');
    const result = logic.notesForAppend(chords, [{ stopTick: 768 }, { stopTick: 1200 }], 96);
    expect(result.appendAt).toBe(1200);
    expect(result.notes.slice(0, 3).map(({ tick, lengthTicks }) => [tick, lengthTicks])).toEqual([[1200, 384], [1200, 384], [1200, 384]]);
    expect(result.notes.slice(3).map(({ tick, lengthTicks }) => [tick, lengthTicks])).toEqual([[1584, 384], [1584, 384], [1584, 384]]);
  });

  it('offers close voicing while preserving chord pitch classes and roots mode', () => {
    const chords = logic.parseProgression('C - F - G - C');
    const close = logic.voiceLeadProgression(chords, 'close');
    expect(close.map((chord) => chord.notes.map((note) => note.pitch % 12).sort((a, b) => a - b))).toEqual(
      chords.map((chord) => chord.notes.map((note) => note.pitch % 12).sort((a, b) => a - b)),
    );
    const travel = (rows) => rows.slice(1).reduce((sum, chord, i) => {
      const current = chord.notes.map((note) => note.pitch).sort((a, b) => a - b);
      const previous = rows[i].notes.map((note) => note.pitch).sort((a, b) => a - b);
      return sum + current.reduce((n, pitch, j) => n + Math.abs(pitch - previous[j]), 0);
    }, 0);
    expect(travel(close)).toBeLessThan(travel(chords));
    expect(logic.voiceLeadProgression(chords, 'root').map((c) => c.notes.map((n) => n.pitch))).toEqual(chords.map((c) => c.notes.map((n) => n.pitch)));
  });

  it('scales humanized velocities and note lengths for global dynamics', () => {
    const chords = logic.applyDynamics(logic.strumProgression(logic.parseProgression('C'), { enabled: true, amountMs: 30 }), { velocity: 80, articulation: 75 });
    expect(chords[0].notes.map((note) => note.velocity)).toEqual([82, 75, 74]);
    expect(chords[0].notes.every((note) => note.lengthBeats > 0 && note.lengthBeats <= 3)).toBe(true);
    const midiNotes = logic.notesForClip(chords, 0, 100);
    expect(midiNotes.every((note) => note.velocity >= 1 && note.velocity <= 127 && note.stopTick > note.startTick)).toBe(true);
    expect(() => logic.applyDynamics(chords, { velocity: 0 })).toThrow(/Velocity/);
    expect(() => logic.applyDynamics(chords, { articulation: 101 })).toThrow(/Articulation/);
  });

  it('saves, renames, and deletes named progression favorites', () => {
    const one = logic.saveFavorite([], 'Verse', 'C - G - Am');
    expect(one).toEqual([{ name: 'Verse', progression: 'C - G - Am' }]);
    expect(logic.renameFavorite(one, 'Verse', 'Chorus')).toEqual([{ name: 'Chorus', progression: 'C - G - Am' }]);
    expect(logic.deleteFavorite(one, 'Verse')).toEqual([]);
    expect(() => logic.saveFavorite(one, 'verse', 'F')).toThrow(/already exists/);
  });

  it('rejects invalid summary meter values', () => {
    expect(() => logic.progressionSummary([], 0)).toThrow(/Beats per bar/);
  });

  it('keeps a long progression intact when creating its MIDI clip', async () => {
    const progression = 'A#m7 - G#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - A#m7 - G#m7 - A#m7 - G#m7 - A#m7 - C# - F# - D#m7 - A#m7 - G#m7 - C# - F# - D#m7 - A#m7 - G#m7 - A#m7 - G#m7 - A#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - C# - D#m7 - G#m7 - A#m7 - G#m7 - A#m7 - G#m7 - A#m7 - C# - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - A#m7 - B - A#m7 - B - A#m7 - B - G#/C - C# - A#m7 - B - G#/C - C# - A#m7 - G#m7 - A#m7 - G#m7 - A#m7 - G#m7 - G#/C - C# - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - F# - D#m7 - A#m7 - G#m7 - F#';
    const chords = logic.parseProgression(progression);
    expect(chords).toHaveLength(126);
    const notes = logic.notesForClip(chords, 0, Luna.TICKS_PER_BEAT);
    expect(notes).toHaveLength(466);
    const { engine, session } = await connected();
    const lane = session.playlistFor(session.tracks.items[0]);
    const created = await lane.createNotes(notes);
    await engine.settled();
    expect(created.notes).toHaveLength(466);
    expect(created.clip.midi.notes.items).toHaveLength(466);
  });

  it('carries humanized velocities into clip notes', () => {
    const chords = logic.strumProgression(logic.parseProgression('C'), { enabled: true, amountMs: 35, bpm: 120 });
    const notes = logic.notesForClip(chords, 0, 1000);
    expect(notes.map((note) => note.velocity)).toEqual([103, 94, 92]);
    expect(new Set(notes.map((note) => note.velocity)).size).toBeGreaterThan(1);
  });

  it('formats the transport location', async () => {
    const { engine, session } = await connected();
    expect(logic.locationText(session.transport)).toBe('1|1|000');
    engine.setValue('/sessions/abc', 'location', { tick: Luna.TICKS_PER_BEAT * 5, bar_beat: { bar: 2, beat: 2, tick: 0 } });
    await engine.settled();
    expect(logic.locationText(session.transport)).toBe('2|2|000');
  });

  it('lists tracks with their state', async () => {
    const { session } = await connected();
    expect(logic.rows(session).map((r) => r.name)).toEqual(['Vocal', 'Bass', 'Drums']);
    expect(logic.rows(session)[0]).toMatchObject({ gain: '0.0', muted: false, soloed: false });
  });

  it("runs LUNA's standard shortcuts on the focused session", async () => {
    const { engine, luna } = await connected();
    const shortcuts = new Luna.Shortcuts(luna);
    await shortcuts.run('togglePlayback');
    await engine.settled();
    expect(engine.value('/sessions/abc', 'playing')).toBe(true);
    await shortcuts.run('undo');
    expect(engine.requests.some((r) => r.path.endsWith('/undo'))).toBe(true);
  });
});
