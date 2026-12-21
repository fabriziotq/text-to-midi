// text to midi: DOM wiring. Connects to LUNA, follows the focused
// session, and renders what logic.js computes. Every listener returned by onChange is kept
// so it can be released when the session changes.

const $ = (id) => document.getElementById(id);

let luna;
let session;
let previewChords = [];
let releases = [];
let clipRenderGeneration = 0;
let favoriteStore;
let favorites = [];
const keep = (u) => releases.push(u);
const release = () => {
  for (const u of releases) u();
  releases = [];
};

function renderTracks() {
  const trackSelect = $('track-select');
  if (!trackSelect || !session) return;
  const selectedId = trackSelect.value;
  trackSelect.replaceChildren(new Option('Select a track', ''));
  const midiTracks = session.visibleTracks.filter((track) => ['instrument', 'midi_matrix'].includes(track.trackType.value));
  for (const track of midiTracks) {
    const option = new Option(track.name.value || `Track ${track.id}`, track.id);
    trackSelect.appendChild(option);
  }
  if (session.tracks.byId(selectedId)) trackSelect.value = selectedId;
  renderMidiClips();
}

function renderFavorites() {
  const select = $('favorite-select');
  const selectedName = select.value;
  select.replaceChildren(new Option('Select a saved progression', ''));
  for (const favorite of favorites) select.appendChild(new Option(favorite.name, favorite.name));
  if (favorites.some((favorite) => favorite.name === selectedName)) select.value = selectedName;
  const selected = Boolean(select.value);
  $('favorite-load').disabled = !selected;
  $('favorite-rename').disabled = !selected;
  $('favorite-delete').disabled = !selected;
}

async function saveFavorites(next) {
  favorites = next;
  await favoriteStore.set('progressions', favorites);
  renderFavorites();
}

function bindFavorites() {
  $('favorite-select').addEventListener('change', renderFavorites);
  $('favorite-save').addEventListener('click', async () => {
    try {
      await saveFavorites(AddOnLogic.saveFavorite(favorites, $('favorite-name').value, $('progression-input').value));
      $('favorite-select').value = $('favorite-name').value.trim();
      $('favorite-name').value = '';
      renderFavorites();
      showApplyMessage('Progression saved to favorites.', false);
    } catch (error) { showApplyMessage(error.message, true); }
  });
  $('favorite-load').addEventListener('click', () => {
    const favorite = favorites.find((entry) => entry.name === $('favorite-select').value);
    if (!favorite) return;
    $('progression-input').value = favorite.progression;
    parseProgression();
  });
  $('favorite-rename').addEventListener('click', async () => {
    try {
      await saveFavorites(AddOnLogic.renameFavorite(favorites, $('favorite-select').value, $('favorite-name').value));
      $('favorite-select').value = $('favorite-name').value.trim();
      $('favorite-name').value = '';
      renderFavorites();
    } catch (error) { showApplyMessage(error.message, true); }
  });
  $('favorite-delete').addEventListener('click', async () => {
    await saveFavorites(AddOnLogic.deleteFavorite(favorites, $('favorite-select').value));
  });
}

function bindHelp() {
  const dialog = $('help-dialog');
  $('help-btn').addEventListener('click', () => dialog.showModal());
  $('help-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

async function renderMidiClips() {
  const select = $('clip-select');
  const label = $('clip-select-label');
  const appendMode = $('apply-mode').value === 'append';
  select.hidden = label.hidden = !appendMode;
  if (!session) {
    select.replaceChildren(new Option('Select a MIDI clip', ''));
    return;
  }
  const generation = ++clipRenderGeneration;
  const selectedId = select.value;
  const lanes = session.visibleTracks.map((track) => session.playlistFor(track)).filter(Boolean);
  await Promise.all(lanes.map(async (lane) => {
    await lane.clips.load();
    await lane.clips.membersReady();
  }));
  if (generation !== clipRenderGeneration) return;
  select.replaceChildren(new Option('Select a MIDI clip', ''));
  for (const track of session.visibleTracks) {
    const lane = session.playlistFor(track);
    for (const clip of lane?.clips.items ?? []) {
      if (clip.clipType.value === 'midi') select.appendChild(new Option(`${track.name.value || track.id} · ${session.musical.timeline.formatBarBeat(clip.start.value ?? 0)}`, clip.id));
    }
  }
  if ([...select.options].some((option) => option.value === selectedId)) select.value = selectedId;
}

function renderPreview(parsedChords) {
  const preview = $('preview');
  preview.replaceChildren();
  const heading = document.createElement('h3');
  heading.textContent = 'Live Preview';
  preview.appendChild(heading);
  if (!parsedChords || parsedChords.length === 0) {
    const message = document.createElement('p');
    message.textContent = 'Enter a progression to preview its chords.';
    preview.appendChild(message);
    return;
  }

  const timeline = document.createElement('div');
  timeline.className = 'chord-timeline';
  for (const [index, chord] of parsedChords.entries()) {
    const block = document.createElement('div');
    block.className = 'chord-display';
    block.style.width = `${Math.max(72, 180 * chord.duration / measureDurationBeats())}px`;
    const name = document.createElement('strong');
    name.className = 'chord-name';
    name.textContent = chord.chord;
    const duration = document.createElement('span');
    duration.className = 'duration';
    const bars = chord.duration / measureDurationBeats();
    duration.textContent = `${Number.isInteger(bars) ? bars : bars.toFixed(2)} ${bars === 1 ? 'bar' : 'bars'} · ${chord.duration} beats`;
    const notes = document.createElement('div');
    notes.className = 'notes-list';
    chord.notes.forEach(note => {
      const noteName = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][note.pitch % 12];
      const chip = document.createElement('span');
      chip.className = `note pitch-${note.pitch % 12}`;
      chip.textContent = `${noteName}${Math.floor(note.pitch / 12) - 1} · v${note.velocity ?? 100}${note.strumMs ? ` · +${note.strumMs.toFixed(0)}ms` : ''}`;
      notes.appendChild(chip);
    });
    block.append(name, duration, notes);
    const handle = document.createElement('span');
    handle.className = 'resize-handle';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-label', `Resize ${chord.chord}`);
    handle.addEventListener('pointerdown', (event) => startChordResize(event, index));
    block.appendChild(handle);
    timeline.appendChild(block);
  }
  preview.appendChild(timeline);
}

function startChordResize(event, index) {
  event.preventDefault();
  const originX = event.clientX;
  const originalDuration = previewChords[index]?.duration;
  if (!originalDuration) return;
  const beatsPerBar = measureDurationBeats();
  const minimum = Math.max(0.25, beatsPerBar / 16);
  const move = (moveEvent) => {
    const raw = originalDuration + ((moveEvent.clientX - originX) / 180) * beatsPerBar;
    const duration = Math.max(minimum, Math.round(raw / minimum) * minimum);
    previewChords = AddOnLogic.resizeProgression(previewChords, index, duration);
    renderPreview(previewChords);
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop, { once: true });
  window.addEventListener('pointercancel', stop, { once: true });
}

function measureDurationBeats() {
  const signature = session?.transport.timeSignature.value;
  if (!signature?.numerator || !signature?.denominator) return 4;
  return signature.numerator * (4 / signature.denominator);
}

function parseChordInput(progression, baseOctave) {
  if ($('notation-mode').value === 'degrees') {
    return AddOnLogic.parseDegrees(progression, $('key-tonic').value, $('key-mode').value, measureDurationBeats(), baseOctave);
  }
  return AddOnLogic.parseProgression(progression, measureDurationBeats(), baseOctave);
}

function syncNotationControls() {
  $('degree-controls').hidden = $('notation-mode').value !== 'degrees';
  $('progression-input').placeholder = $('notation-mode').value === 'degrees'
    ? 'Enter degrees (e.g., v – i – V6 – i – iv – i – V)'
    : 'Enter chords (e.g., C, G, Am, F or do mayor - sol - la menor - fa)';
}

function parseProgression() {
  const progression = $('progression-input').value;
  const baseOctave = parseInt($('base-octave').value) || 3;
  
  if (!progression.trim()) {
    previewChords = [];
    renderPreview([]);
    updateApplySummary();
    return;
  }
  
  try {
    const chords = AddOnLogic.voiceLeadProgression(
      parseChordInput(progression, baseOctave),
      $('voicing-select').value,
    );
    previewChords = AddOnLogic.applyDynamics(AddOnLogic.strumProgression(chords, {
      enabled: $('strum-enabled').checked,
      amountMs: Number($('strum-amount').value),
      direction: $('strum-direction').value,
      bpm: session?.transport.tempo.value ?? 120,
    }), { velocity: Number($('velocity-control').value), articulation: Number($('articulation-control').value) });
    renderPreview(previewChords);
    updateApplySummary();
  } catch (error) {
    previewChords = [];
    const preview = $('preview');
    preview.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Live Preview';
    const message = document.createElement('p');
    message.style.color = '#ff6b6b';
    message.textContent = `Error: ${error.message}`;
    preview.append(heading, message);
    previewChords = [];
    updateApplySummary(error.message);
  }
}

function updateApplySummary(error) {
  const output = $('apply-summary');
  const button = $('apply-btn');
  const track = session?.tracks.byId($('track-select').value);
  if (error) {
    output.textContent = `Cannot apply: ${error}`;
    button.disabled = true;
    return;
  }
  if (!previewChords.length) {
    output.textContent = 'Enter a progression to see the MIDI summary.';
    button.disabled = true;
    return;
  }
  const summary = AddOnLogic.progressionSummary(previewChords, measureDurationBeats());
  const appendMode = $('apply-mode').value === 'append';
  const clip = appendMode ? session?.playlists.items.flatMap((lane) => lane.clips.items).find((item) => item.id === $('clip-select').value) : undefined;
  const destination = appendMode ? (clip ? `MIDI clip: ${clip.id}` : 'Select a MIDI clip') : (track ? `Track: ${track.name.value || track.id}` : 'Select a MIDI track');
  output.textContent = `${summary.chords} chords · ${summary.notes} notes · ${summary.bars.toFixed(2)} bars (${summary.beats} beats) · ${destination}`;
  button.disabled = appendMode ? !clip : !track;
}

async function bindSession() {
  release();
  session = luna.sessions.current();
  if (!session) {
    $('status').textContent = 'no session open';
    renderTracks();
    return;
  }
  await session.ready();
  $('status').textContent = session.name.value ?? session.uid;

  const t = session.transport;
  const paintTransport = () => {
    $('location').textContent = AddOnLogic.locationText(t);
    $('play').classList.toggle('on', t.playing.value === true);
  };
  paintTransport();
  keep(t.location.onChange(paintTransport));
  keep(t.playing.onChange(paintTransport));
  $('play').onclick = () => t.play();
  $('stop').onclick = () => t.stop();

  renderTracks();
  keep(session.tracks.onChange(renderTracks));
  await Promise.all(session.visibleTracks.map((track) => session.playlistFor(track)?.clips.load()));
  renderMidiClips();
  for (const lane of session.playlists.items) keep(lane.clips.onChange(() => { void renderMidiClips(); }));
  
  // Add event listeners for our new UI elements
  $('parse-btn').onclick = parseProgression;
  $('apply-btn').onclick = applyNotes;
  $('apply-mode').addEventListener('change', () => { renderMidiClips(); updateApplySummary(); });
  $('clip-select').addEventListener('change', updateApplySummary);
  $('track-select').addEventListener('change', () => updateApplySummary());
  $('progression-input').addEventListener('input', parseProgression);
  $('base-octave').addEventListener('input', parseProgression);
  $('voicing-select').addEventListener('change', parseProgression);
  $('velocity-control').addEventListener('input', () => { $('velocity-readout').textContent = `${$('velocity-control').value}%`; parseProgression(); });
  $('articulation-control').addEventListener('input', () => { $('articulation-readout').textContent = `${$('articulation-control').value}%`; parseProgression(); });
  $('strum-enabled').addEventListener('change', parseProgression);
  $('strum-amount').addEventListener('input', parseProgression);
  $('strum-direction').addEventListener('change', parseProgression);
  $('strum-amount').addEventListener('input', () => { $('strum-readout').textContent = `${$('strum-amount').value} ms`; });
  keep(t.location.onChange(parseProgression));
  keep(t.timeSignature.onChange(parseProgression));
}

async function applyNotes() {
  const progression = $('progression-input').value;
  const baseOctave = parseInt($('base-octave').value) || 3;
  const selectedTrackId = $('track-select').value;
  const button = $('apply-btn');
  if (!progression.trim()) {
    showApplyMessage('Enter a chord progression first.', true);
    return;
  }
  if ($('apply-mode').value === 'new' && !selectedTrackId) {
    showApplyMessage('Select a target track first.', true);
    return;
  }

  try {
    const chords = AddOnLogic.applyDynamics(AddOnLogic.strumProgression(
      AddOnLogic.voiceLeadProgression(parseChordInput(progression, baseOctave), $('voicing-select').value),
      { enabled: $('strum-enabled').checked, amountMs: Number($('strum-amount').value), direction: $('strum-direction').value, bpm: session.transport.tempo.value ?? 120 },
    ), { velocity: Number($('velocity-control').value), articulation: Number($('articulation-control').value) });
    button.disabled = true;
    if ($('apply-mode').value === 'append') {
      const clip = session.playlists.items.flatMap((lane) => lane.clips.items).find((item) => item.id === $('clip-select').value);
      if (!clip || clip.clipType.value !== 'midi') throw new Error('Select an available MIDI clip.');
      await clip.midi.ready();
      const { appendAt, notes } = AddOnLogic.notesForAppend(chords, clip.midi.notes.items, Luna.TICKS_PER_BEAT);
      const clipStart = clip.start.value ?? 0;
      const currentEnd = clip.stop.value ?? clipStart;
      const phraseBeats = Math.max(...chords.map((chord) => chord.start + chord.duration));
      const nextEnd = clipStart + appendAt + Math.round(phraseBeats * Luna.TICKS_PER_BEAT);
      if (nextEnd > currentEnd) await clip.trim(clipStart, nextEnd);
      await clip.addNotes(notes);
      showApplyMessage(`Appended ${notes.length} notes to MIDI clip “${clip.id}”.`, false);
    } else {
      const track = session.tracks.byId(selectedTrackId);
      if (!track || !['instrument', 'midi_matrix'].includes(track.trackType.value)) throw new Error('Select an instrument or MIDI track.');
      const lane = session.playlistFor(track);
      if (!lane) throw new Error('The selected track has no active MIDI playlist.');
      const startTick = session.transport.tick;
      if (!Number.isFinite(startTick)) throw new Error('LUNA has not provided the current cursor position yet.');
      const notes = AddOnLogic.notesForClip(chords, startTick, Luna.TICKS_PER_BEAT);
      const result = await lane.createNotes(notes);
      await lane.clips.membersReady();
      await renderMidiClips();
      showApplyMessage(`Created a MIDI clip with ${result.notes.length} notes on “${track.name.value || selectedTrackId}”.`, false);
    }
  } catch (error) {
    showApplyMessage(`Could not apply notes: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

function showApplyMessage(message, isError) {
  let output = $('apply-status');
  if (!output) {
    output = document.createElement('p');
    output.id = 'apply-status';
    $('preview').appendChild(output);
  }
  output.textContent = message;
  output.style.color = isError ? '#ff6b6b' : '#1dd1a1';
}

async function connect() {
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on
      // localhost.
      luna = await Luna.connect();
      break;
    } catch (e) {
      $('status').textContent = e instanceof Luna.NotRunning ? 'waiting for LUNA...' : e.message;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // LUNA's standard undo, redo, play and record keys, for any key this page does not handle.
  // To take a key over, handle it here and call preventDefault(); to change one, pass
  // { bindings }. They act on the focused session, so there is nothing to rebind.
  Luna.bindShortcuts(luna);
  favoriteStore = luna.storage.context('com.example.my_add_on');
  favorites = await favoriteStore.get('progressions') ?? [];
  renderFavorites();
  bindFavorites();
  bindHelp();
  syncNotationControls();
  $('notation-mode').addEventListener('change', () => { syncNotationControls(); parseProgression(); });
  $('key-tonic').addEventListener('change', parseProgression);
  $('key-mode').addEventListener('change', parseProgression);
  await luna.sessions.ready();
  luna.sessions.focused.onChange(bindSession);
  luna.sessions.onChange(bindSession);
  luna.status.onChange(() => {
    if (luna.status.value === 'disconnected') $('status').textContent = 'reconnecting...';
  });
  await bindSession();
}

connect();
