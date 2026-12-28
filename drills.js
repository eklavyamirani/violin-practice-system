// Custom drill import/export: parse and validate drill JSON, turn it into practice items, and write it back out.
// Works in the browser (window.DrillIO) and in Node (module.exports) for testing.
(function (root) {
  const FORMAT = "fingerboard-coach/drill@1";
  const REPORT_FORMAT = "fingerboard-coach/report@1";
  const OPEN = { G: 55, D: 62, A: 69, E: 76 };
  const OPEN_DIATONIC = { G: 25, D: 29, A: 33, E: 37 }; // octave * 7 + letter index (C = 0)
  const LETTERS = "CDEFGAB";
  const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];
  const ACC_SIGN = { "-2": "𝄫", "-1": "♭", 0: "", 1: "♯", 2: "𝄪" };
  const LIMITS = { notes: 64, expanded: 160, repeat: 10, title: 80, goal: 200, tips: 600 };
  // Note lengths in beats: from a 16th (0.25) up to 8 beats, in 16ths or triplets
  const okBeats = (b) => typeof b === "number" && b >= 0.25 && b <= 8 && Math.abs(b * 12 - Math.round(b * 12)) < 0.02;
  const snapBeats = (b) => Math.round(b * 12) / 12;

  // "C#6", "Bb4", "F##5", "E♭5", "Cx6" → { midi, label, oct, letter }
  function parseNote(text) {
    if (typeof text !== "string") return null;
    const m = text.trim().match(/^([A-Ga-g])(##|bb|#|b|x|♯|♭|𝄪|𝄫)?(-?\d)$/);
    if (!m) return null;
    const letter = LETTERS.indexOf(m[1].toUpperCase());
    const acc = { "#": 1, "♯": 1, "##": 2, x: 2, "𝄪": 2, b: -1, "♭": -1, bb: -2, "𝄫": -2 }[m[2]] || 0;
    const oct = +m[3];
    return { midi: (oct + 1) * 12 + NATURAL_PC[letter] + acc, label: LETTERS[letter] + ACC_SIGN[acc], oct, letter, acc };
  }
  const noteText = (it) => it.label.replace("𝄪", "##").replace("𝄫", "bb").replace("♯", "#").replace("♭", "b") + it.oct;
  const midiText = (m) => ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"][((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "drill";

  // LLM replies often wrap JSON in a ```json fence or add a sentence around it
  function extractJSON(text) {
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    const body = (fence ? fence[1] : text).trim();
    try { return { value: JSON.parse(body) }; } catch (e) {
      const a = body.indexOf("{"), b = body.lastIndexOf("}");
      if (a >= 0 && b > a) try { return { value: JSON.parse(body.slice(a, b + 1)) }; } catch (e2) {}
      return { error: `That isn't valid JSON (${e.message}).` };
    }
  }

  // limits: a part joined from several passages (works.js) may be longer than a drill
  function validateDrill(d, where, limits = LIMITS) {
    const errors = [], warnings = [];
    const err = (path, msg) => errors.push(`${where}${path}: ${msg}`);
    const warn = (path, msg) => warnings.push(`${where}${path}: ${msg}`);
    if (!d || typeof d !== "object" || Array.isArray(d)) return { errors: [`${where}: expected a drill object.`], warnings };
    if (d.format !== undefined && d.format !== FORMAT) warn(".format", `expected "${FORMAT}", got ${JSON.stringify(d.format)}. Reading it as version 1 anyway.`);
    if (typeof d.title !== "string" || !d.title.trim()) err(".title", "required, a short name for the drill.");
    else if (d.title.length > LIMITS.title) err(".title", `keep it under ${LIMITS.title} characters.`);
    for (const k of ["goal", "tips", "key"]) if (d[k] !== undefined && typeof d[k] !== "string") err(`.${k}`, "must be a string.");
    if (typeof d.goal === "string" && d.goal.length > LIMITS.goal) err(".goal", `keep it under ${LIMITS.goal} characters.`);
    if (typeof d.tips === "string" && d.tips.length > LIMITS.tips) err(".tips", `keep it under ${LIMITS.tips} characters.`);
    if (d.drone !== undefined && !parseNote(String(d.drone) + "4")) err(".drone", `a pitch class like "G", "Bb" or "F#"; got ${JSON.stringify(d.drone)}.`);
    const repeat = d.repeat === undefined ? 1 : d.repeat;
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > LIMITS.repeat) err(".repeat", `a whole number from 1 to ${LIMITS.repeat}.`);
    if (d.upAndBack !== undefined && typeof d.upAndBack !== "boolean") err(".upAndBack", "must be true or false.");
    if (d.bpm !== undefined && (!Number.isInteger(d.bpm) || d.bpm < 30 || d.bpm > 200)) err(".bpm", "a whole number from 30 to 200 (beats per minute).");
    if (d.notesPerBeat !== undefined && (!Number.isInteger(d.notesPerBeat) || d.notesPerBeat < 1 || d.notesPerBeat > 4)) err(".notesPerBeat", "1, 2, 3 or 4.");
    if (!Array.isArray(d.notes) || d.notes.length < 2) { err(".notes", "required, a list of at least 2 notes."); return { errors, warnings }; }
    if (d.notes.length > limits.notes) err(".notes", `at most ${limits.notes} notes; use "repeat" to loop a shorter pattern.`);
    // A drill with note lengths is a rhythm drill: played to the click, and the same pitch may repeat
    const rhythmic = d.notes.some((n) => n && typeof n === "object" && (n.beats !== undefined || n.rest !== undefined));
    if (d.beatsPerBar !== undefined && (!Number.isInteger(d.beatsPerBar) || d.beatsPerBar < 2 || d.beatsPerBar > 6)) err(".beatsPerBar", "a whole number from 2 to 6.");
    if (d.beatUnit !== undefined && d.beatUnit !== 4 && d.beatUnit !== 8) err(".beatUnit", "4 (a beat is a quarter) or 8 (a beat is an 8th, for 3/8 and 6/8).");
    if (d.beatUnit !== undefined && !rhythmic) warn(".beatUnit", "ignored: only a drill whose notes have beats is written in a metre.");
    const bar = d.beatsPerBar || 4;
    if (d.pickup !== undefined && !(okBeats(d.pickup) && d.pickup < bar)) err(".pickup", `how many beats come before the first bar line: from 0.25 to less than a bar (${bar}); got ${JSON.stringify(d.pickup)}.`);
    if (d.pickup !== undefined && !rhythmic) warn(".pickup", "ignored: only a drill whose notes have beats has bar lines.");
    if (rhythmic && d.upAndBack) err(".upAndBack", "can't be used when notes have beats: a rhythm doesn't run backwards. Write the notes out instead.");
    if (rhythmic && d.notesPerBeat !== undefined) warn(".notesPerBeat", "ignored when notes have beats.");

    if (!rhythmic && d.upAndBack && d.notes.some((n) => n && n.slur)) err(".upAndBack", "can't be used with slurs: the way back needs its own. Write the notes out instead.");

    const items = d.notes.map((n, i) => {
      const p = `.notes[${i}]`;
      if (!n || typeof n !== "object") { err(p, "each note must be an object like {\"note\": \"C6\", \"string\": \"E\", \"finger\": 1, \"position\": 5}."); return null; }
      if (n.rest !== undefined) {
        if (!okBeats(n.rest)) { err(`${p}.rest`, `a length in beats from 0.25 to 8, in 16ths (0.25) or triplets (1/3); got ${JSON.stringify(n.rest)}.`); return null; }
        return { rest: snapBeats(n.rest) };
      }
      if (rhythmic && !okBeats(n.beats)) { err(`${p}.beats`, n.beats === undefined ? "every note needs beats once any note has them, e.g. 1 = quarter, 0.5 = 8th, 1.5 = dotted quarter, 2 = half." : `a length in beats from 0.25 to 8, in 16ths (0.25) or triplets (1/3); got ${JSON.stringify(n.beats)}.`); return null; }
      const pn = parseNote(n.note);
      if (!pn) { err(`${p}.note`, `${JSON.stringify(n.note)} isn't a note name. Use scientific pitch with ASCII accidentals, e.g. "C#6", "Bb4".`); return null; }
      const s = typeof n.string === "string" ? n.string.toUpperCase() : n.string;
      if (!(s in OPEN)) { err(`${p}.string`, `must be "G", "D", "A" or "E"; got ${JSON.stringify(n.string)}.`); return null; }
      const finger = String(n.finger);
      if (!["0", "1", "2", "3", "4", "4x"].includes(finger)) { err(`${p}.finger`, `0 (open), 1–4, or "4x" (stretched 4th); got ${JSON.stringify(n.finger)}.`); return null; }
      if (pn.midi < OPEN[s]) { err(`${p}.note`, `${n.note} is below the open ${s} string, so it can't be played there.`); return null; }
      if (pn.midi > OPEN[s] + 26) { err(`${p}.note`, `${n.note} is too high to practise on the ${s} string.`); return null; }
      let pos = null;
      if (finger === "0") {
        if (pn.midi !== OPEN[s]) err(`${p}.finger`, `finger 0 means the open ${s} string, but the note is ${n.note}.`);
        if (n.position !== undefined && n.position !== null) warn(`${p}.position`, "ignored for an open string.");
      } else {
        if (!Number.isInteger(n.position) || n.position < 1 || n.position > 12) { err(`${p}.position`, `a whole number from 1 to 12; got ${JSON.stringify(n.position)}.`); return null; }
        pos = n.position;
        const steps = pn.oct * 7 + pn.letter - OPEN_DIATONIC[s];
        const expected = pos + (finger === "4x" ? 5 : +finger) - 1;
        if (Math.abs(steps - expected) > 1)
          warn(p, `${n.note} on the ${s} string is ${steps} letter-names above the open string, but finger ${finger} in position ${pos} is usually ${expected}. Check the finger or position.`);
      }
      const item = { midi: pn.midi, string: s, finger, pos, key: pn.midi + s, label: pn.label, oct: pn.oct };
      if (rhythmic) item.beats = snapBeats(n.beats);
      if (n.slur !== undefined) {
        const nx = d.notes[i + 1];
        if (typeof n.slur !== "boolean") err(`${p}.slur`, "must be true or false.");
        else if (n.slur && (!nx || nx.rest !== undefined)) err(`${p}.slur`, `true means "in the same bow as the next note", but ${nx ? "a rest" : "nothing"} comes next. Leave it out on the last note of a slur.`);
        else if (n.slur) {
          item.slur = true;
          const pn2 = parseNote(nx.note);
          if (pn2 && pn2.midi === pn.midi) warn(`${p}.slur`, `${n.note} is slurred to the same note. The app only hears a repeat with a small stop in the bow; if it's a tie, write one longer note.`);
        }
      }
      if (n.guide !== undefined) {
        const g = parseNote(n.guide);
        if (!g) err(`${p}.guide`, `${JSON.stringify(n.guide)} isn't a note name.`);
        else if (g.midi === pn.midi) err(`${p}.guide`, "the guide note can't be the target note itself.");
        else if (g.midi < OPEN[s] || g.midi > OPEN[s] + 26) err(`${p}.guide`, `${n.guide} isn't on the ${s} string.`);
        else item.guide = { midi: g.midi, label: g.label, oct: g.oct, string: s, pos };
      }
      return item;
    });
    if (errors.length) return { errors, warnings };
    if (items.filter((x) => !x.rest).length < 2) { err(".notes", "needs at least 2 notes besides the rests."); return { errors, warnings }; }

    let seq = items;
    if (d.upAndBack) seq = seq.concat(seq.slice(0, -1).reverse());
    const base = seq, once = base.length;
    for (let r = 1; r < repeat; r++) seq = seq.concat(base);
    if (rhythmic) {
      // Lay the notes out in time: each gets its start (in beats from the first downbeat, so a pickup's are below 0);
      // rests only move time on
      const pickup = d.pickup === undefined ? 0 : snapBeats(d.pickup);
      let at = -pickup, lead = -pickup;
      for (const x of items) { if (lead > -1e-6) break; lead += x.rest || x.beats; }
      if (lead > 1e-6) warn(".pickup", `${pickup} beats, but no note starts on the first downbeat after it. Check the lengths of the first notes.`);
      const timed = [];
      for (const x of seq) { if (!x.rest) timed.push({ ...x, at }); at += x.rest || x.beats; }
      if (timed.length > limits.expanded) err("", `expands to ${timed.length} notes with repeat; keep it to ${limits.expanded}.`);
      return { errors, warnings, seq: timed, rhythm: { total: at, bar, unit: d.beatUnit || 4, pickup } };
    }
    if (seq.length > LIMITS.expanded) err("", `expands to ${seq.length} notes with upAndBack/repeat; keep it to ${LIMITS.expanded}.`);
    for (let i = 1; i < seq.length; i++) {
      if (seq[i].midi !== seq[i - 1].midi) continue;
      const a = (i - 1) % once, b = i % once;
      const at = i < once ? (d.upAndBack && i >= items.length ? "where upAndBack turns around" : `notes[${a}] and notes[${b}]`) : "where the repeat loops back to the start";
      err(".notes", `two notes in a row have the same pitch (${noteText(seq[i])}) ${at}. The app moves on when the pitch changes, so put a different note between them.`);
      break;
    }
    return { errors, warnings, seq, rhythm: null };
  }

  // Parse pasted text or a file: one drill, a list, or {"drills": [...]}
  function parseImport(text) {
    const j = extractJSON(String(text || ""));
    if (j.error) return { drills: [], errors: [j.error], warnings: [] };
    const v = j.value;
    const list = Array.isArray(v) ? v : Array.isArray(v && v.drills) ? v.drills : v && v.format === REPORT_FORMAT && v.drill ? [v.drill] : [v];
    const drills = [], errors = [], warnings = [];
    list.forEach((d, i) => {
      const where = list.length > 1 ? `drills[${i}]` : "drill";
      const r = validateDrill(d, where);
      errors.push(...r.errors); warnings.push(...r.warnings);
      if (!r.errors.length) drills.push(normalize(d));
    });
    return { drills: errors.length ? [] : drills, errors, warnings };
  }

  // Keep only the fields we know, so stored drills stay clean
  function normalize(d) {
    const out = { format: FORMAT, title: d.title.trim() };
    for (const k of ["goal", "tips", "key"]) if (d[k]) out[k] = d[k].trim();
    if (d.drone) out.drone = String(d.drone);
    out.notes = d.notes.map((n) => {
      if (n.rest !== undefined) return { rest: n.rest };
      const o = { note: n.note.trim(), string: n.string.toUpperCase(), finger: String(n.finger) === "4x" ? "4x" : +n.finger };
      if (String(n.finger) !== "0") o.position = n.position;
      if (n.guide) o.guide = n.guide.trim();
      if (n.beats !== undefined) o.beats = n.beats;
      if (n.slur) o.slur = true;
      return o;
    });
    if (d.beatsPerBar) out.beatsPerBar = d.beatsPerBar;
    if (d.beatUnit === 8) out.beatUnit = 8;
    if (d.pickup) out.pickup = d.pickup;
    if (d.upAndBack) out.upAndBack = true;
    if (d.repeat && d.repeat > 1) out.repeat = d.repeat;
    if (d.bpm) out.bpm = d.bpm;
    if (d.notesPerBeat) out.notesPerBeat = d.notesPerBeat;
    return out;
  }

  // A stored drill → the exercise shape the app practises
  function toExercise(d, limits) {
    const { seq, rhythm } = validateDrill(d, "drill", limits);
    const withFrom = seq.map((it, i) => (it.guide && i > 0 ? { ...it, from: seq[i - 1] } : it));
    const strings = ["G", "D", "A", "E"].filter((s) => seq.some((n) => n.string === s));
    const positions = [...new Set(seq.map((n) => n.pos).filter(Boolean))].sort((a, b) => a - b);
    const ordinal = (n) => n + (n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th");
    const bars = rhythm && Math.ceil(rhythm.total / rhythm.bar - 1e-6);
    return { id: "c-" + slug(d.title), custom: true, def: d, group: "My drills", name: d.title, notes: withFrom, key: d.key, drone: d.drone, goal: d.goal, rhythm,
      frame: `${seq.length} notes${rhythm ? ` · ${bars} bar${bars > 1 ? "s" : ""}` : ""} · ${strings.join(" & ")} string${strings.length > 1 ? "s" : ""}${positions.length ? ` · ${positions.map(ordinal).join(" & ")} position` : ""}`,
      tip: [d.goal ? `Goal: ${d.goal}` : "", d.tips || ""].filter(Boolean).join(" ") || "Imported drill." };
  }

  // Any practised sequence (built-in or custom) → drill JSON that can be imported again
  function fromSequence(title, seq, extra = {}) {
    return { format: FORMAT, title, ...extra, notes: seq.map((it) => {
      const o = { note: noteText(it), string: it.string, finger: it.finger === "4x" ? "4x" : +it.finger };
      if (it.pos) o.position = it.pos;
      if (it.guide) o.guide = noteText(it.guide);
      if (it.beats !== undefined) o.beats = Math.round(it.beats * 1000) / 1000;
      if (it.slur) o.slur = true;
      return o;
    }) };
  }

  const FORMAT_DOC = `# Fingerboard Coach drill format (v1)

A drill is a JSON object. Paste it into the **My drills** tab (Import), or save it as a .json file and load it there.

## Drill fields
- format: "${FORMAT}" (recommended)
- title (required, ≤ ${LIMITS.title} chars): the drill's name in the list. Importing a drill with the same title replaces the old one.
- goal (optional, ≤ ${LIMITS.goal} chars): what the drill fixes, e.g. "Stop landing sharp on B5 after shifting down".
- tips (optional, ≤ ${LIMITS.tips} chars): coaching shown before the drill starts.
- key (optional): e.g. "G major". Used in wrong-note hints.
- drone (optional): pitch class for the drone, e.g. "G", "Bb", "F#".
- notes (required, 2–${LIMITS.notes} items), played in order. Each note has:
  - note (required): scientific pitch with ASCII accidentals, e.g. "C#6", "Bb4". Middle C = C4, A4 = the open A string.
  - string (required): "G", "D", "A" or "E".
  - finger (required): 0 (open string), 1, 2, 3, 4, or "4x" (4th finger stretched one note higher).
  - position (whole number 1–12, required unless finger is 0). In Nth position the 1st finger plays the note N letter-names above the open string, and the key decides its accidental. Example: A string, 3rd position, finger 1 = D5; E string, 5th position, finger 1 = C6.
  - guide (optional): a guide note for a shift, e.g. "A5". It is shown when this note is reached by a shift, and sounding it is not counted as a wrong note. It must be on the same string. Classic use when shifting down from finger 1 to finger 2: the guide is where finger 1 lands in the new position.
  - slur (optional): true when this note is in the same bow as the next one. Four notes under one slur: true on the first three. Shown on the staff; the bowing itself isn't scored.
- upAndBack (optional, default false): after the last note, play the notes again in reverse without repeating the turning note.
- repeat (optional, 1–${LIMITS.repeat}, default 1): play the whole sequence this many times.
- bpm (optional, 30–200): starting tempo for Tempo mode (metronome). After that the tempo ladder takes over.
- notesPerBeat (optional, 1–4, default 1): how many notes fit in each click in Tempo mode.
- beatsPerBar (optional, 2–6, default 4): for rhythm drills (below), where the bar lines and the accented click go.
- beatUnit (optional, 4 or 8, default 4): for rhythm drills, the note that gets one beat. In 3/8 and 6/8 set 8 (with beatsPerBar 3 or 6): then beats and bpm count 8ths.
- pickup (optional): for rhythm drills, how many beats of the first notes come before the first bar line, e.g. 0.5 for an 8th.

## Rhythm drills
Give every note a length and the drill becomes a rhythm drill, for practising the rhythm of a passage from a piece:
- beats (on every note): its written length in beats. 0.25 = 16th, 0.5 = 8th, 0.75 = dotted 8th, 1 = quarter, 1.5 = dotted quarter, 2 = half, 3 = dotted half, 4 = whole; triplet 8ths are 1/3 (0.333 is fine). With beatUnit 8 a beat is an 8th: 0.5 = 16th, 1 = 8th, 1.5 = dotted 8th, 2 = quarter, 3 = dotted quarter, 6 = dotted half.
- Rests are entries of their own in "notes": {"rest": 0.5}. Write tied notes as one note with the combined length.
- The drill starts on the first downbeat after a one-bar count-in. A pickup (upbeat) goes first in "notes", with its length in "pickup": it's played in the last part of the count-in, so an 8th comes on “4 &”. Don't write rests before it.
- The same pitch may repeat (repeated notes, hooked bowings). The app hears a repeat as a dip in loudness, so each repeated note needs its own bow or a small stop in the bow.
- It is always played with the metronome, with extra clicks between the beats at a slow tempo that go away as the player stays with them. The player can listen to it first.
- Each note is scored on pitch, on when it starts (against the click) and, for notes of 1½ beats or more, on how long it sounds.
- upAndBack isn't allowed; repeat is.

## Rules
- Two notes in a row must not have the same pitch, because the app moves on when the pitch changes. This also applies where a repeat loops back to the start and where upAndBack turns around.
- A note must be playable on its string: from the open string up to about two octaves above it.
- When the position changes between two notes, the app treats it as a shift (up or down) and gives shift-specific coaching.
- After upAndBack and repeat, a drill can have at most ${LIMITS.expanded} notes.
- To import several drills at once: {"format": "${FORMAT}", "drills": [ {...}, {...} ]}.
- A report (below) can also be imported; its drill is taken from it.

## Writing a good drill
- Isolate the problem. Alternate the hard move with its starting note and use "repeat", e.g. C6 → B5 → C6 → B5.
- Keep it to 8–24 notes, so one run takes under a minute.
- Add guide notes to shifts down onto a higher finger.
- Once the isolated move is reliable, put it back into a longer scale passage.
- For speed work, set bpm about 20% below the tempo where the player's notes stay clean. The tempo ladder then goes up 6% after 3 passed runs in a row, and down 8% after 2 misses in a row.

Rhythm example (a dotted quarter and an 8th, then a half note):
{
  "format": "${FORMAT}",
  "title": "Open A: dotted quarter, 8th, half",
  "bpm": 60,
  "notes": [
    { "note": "A4", "string": "A", "finger": 0, "beats": 1.5 },
    { "note": "A4", "string": "A", "finger": 0, "beats": 0.5 },
    { "note": "D5", "string": "A", "finger": 3, "position": 1, "beats": 2 }
  ],
  "repeat": 2
}

Two bars of 6/8 (made up), the first with two slurs:
{
  "format": "${FORMAT}",
  "title": "6/8: dotted 8th, 16th, 8th",
  "key": "D major",
  "bpm": 60,
  "beatsPerBar": 6,
  "beatUnit": 8,
  "notes": [
    { "note": "D5", "string": "A", "finger": 3, "position": 1, "beats": 1.5, "slur": true },
    { "note": "C#5", "string": "A", "finger": 2, "position": 1, "beats": 0.5, "slur": true },
    { "note": "D5", "string": "A", "finger": 3, "position": 1, "beats": 1 },
    { "note": "A4", "string": "A", "finger": 0, "beats": 2, "slur": true },
    { "note": "B4", "string": "A", "finger": 1, "position": 1, "beats": 1 },
    { "note": "A4", "string": "A", "finger": 0, "beats": 6 }
  ]
}

## Example
{
  "format": "${FORMAT}",
  "title": "E string: C6 → B5 down-shift",
  "goal": "Stop landing sharp on B5 after shifting from 5th to 3rd position",
  "tips": "Slide finger 1 back to A5 lightly, then drop finger 2 on B5. Let the thumb move with the hand.",
  "key": "G major",
  "drone": "G",
  "notes": [
    { "note": "C6", "string": "E", "finger": 1, "position": 5 },
    { "note": "B5", "string": "E", "finger": 2, "position": 3, "guide": "A5" },
    { "note": "D6", "string": "E", "finger": 2, "position": 5 },
    { "note": "B5", "string": "E", "finger": 2, "position": 3 }
  ],
  "repeat": 3
}

## Reports (export)
"Copy report" (in the results and in My drills) produces JSON with format "${REPORT_FORMAT}":
- drill: the drill in the format above (null for Note Hunt, whose notes are random; see the runs instead).
- context: key, a4 (the player's tuning in Hz), medal, number of runs.
- runs: the last 5 runs, newest first. Each run has:
  - date
  - mode: "lock" (the player holds each note in tune before moving on), "place" (they stop, place the finger, then bow; a miss means lifting it and placing it again), "flow" (they play straight through) or "tempo" (with a metronome; a note counts only if it's in tune and on the beat)
  - bpm, notesPerBeat and timingToleranceMs: only in tempo runs
  - tolerance: ±cents counted as in tune
  - score: fraction of notes in tune
  - keyAcc: the key's accidental per letter C..B (melodic minor adds its natural form).
  - passed: true when score ≥ 0.85
  - landings: one entry per note, with note, string, finger, position, cents, inTune, wrongNoteFirst and shift
    - cents: where the finger first touched down, before any correction. Positive = sharp, negative = flat.
    - fixCents: only when the finger was then slid or adjusted 15¢ or more toward in tune (how far it moved). Notes like this land off and get fixed on the string: a habit to practise away in Place mode.
    - tries: only in Place runs: placements until a clean one (the first try is what's scored).
    - wrongNoteFirst: a different pitch the player played before finding the note, or null.
    - shift: "up", "down" or null.
    - timingMs, onTime and missed: only in tempo runs. timingMs is when the note started compared with the click as heard: + late, − early. missed = the note wasn't heard in its beat window, so cents and timingMs are null. In a rhythm run with ownBeat (below), onTime is judged against the player's own beat, so a note can be onTime with a large timingMs.
    - beats, heldBeats, lastedBeats and held: only in rhythm runs. beats = written length; heldBeats = how long the note sounded; lastedBeats = from its start to the next note's start (null before a rest or at the end); held = false when a note of 1½ beats or more stopped sounding too soon.
  - rhythm: only in rhythm runs. clicksPerBeat (4 = 16ths, 2 = 8ths, 1 = beats; with beatUnit 8: 2 = 16ths, 1 = 8ths), meanOnsetMs (+ dragging, − rushing, against the click), notesOnClick (how many started on the click), ownBeat (null when the run was with the click or had no steady beat; else the player kept a beat of their own and the notes and lengths are judged by it: bpm, pctFaster than the click (− slower), notesOnIt, and jumps: notes that came in early or late after which they carried on evenly), dotted (ratio: median long:short of dotted pairs, 3 = exact; under ~2.5 sounds like a triplet), longNotes (for each length of 1½ beats or more: heldBeats and lastedBeats on average), values (for each written length: the median it actually lasted), evenRuns (runs of equal short notes: how long they lasted and how uneven, in % of their length).
  - coachNotes: the app's own feedback for that run.
  - path: only for Path skills. nodeId, direction ("asc_desc" = up first, "desc_asc" = from the top), counted (false for Lock-in and Place runs), level ("learning" or "mastery"), passed, firstTryOfSession, and metrics: medianAbsCents, meanSignedCents, ascCents and descCents (average signed cents on notes reached going up / coming down), intervalEvennessCents (SD of whole-step sizes), octaveConsistencyCents (largest gap between octaves of the same note), ioiCV (rhythm evenness, Tempo runs only).
- noteTrends: for each note in the drill, collected across all practice: avgCents over the last 20 landings, inTuneRate (share within ±15¢), landings and wrongNotes.
- For Path skills, context.path gives the skill's stage, status (new, learning, consolidating, mastered, review), tempoBpm and targetBpm, asymmetry (score coming down minus going up; negative = coming down is weaker) and daysWithCleanFirstTry.

## Piece reports
The Piece tab records a whole performance, without the score, and exports JSON with format "fingerboard-coach/piece-report@1". Each report includes its own "howToRead" field. It lists every note with its time, intonation and (with a metronome) timing against the click, plus tendencies, out-of-key notes, sections that sped up or slowed down, moments worth listening back to, and summaries of earlier performances of the same piece. Use it to suggest which passages to practise, then write drills (above) for the notes and shifts involved.

## Practice logs
"Copy practice log for Claude" (My drills) exports JSON with format "fingerboard-coach/practice-log@1": one session, a day, or the last 3–30 days, across every drill (the app keeps every run for 90 days). It has its own "howToRead" field. overview: runs, sessions, days, scores and intonation, split into an earlier and a later half with a trend. patterns: intonation after shifts up/down, by finger, position and string, the 30 worst spots (a pitch on a string, across all drills) with their own earlier/later trend, common wrong-note swaps, and timing in tempo runs. drills: each drill's runs, scores and tempos in order. claudeDrills: each imported drill, with its target spots before and after it was added, across all practice. sessions: every run, with coach notes and landings when "every note" is on. Use it to find habits that repeat across drills, write drills for them, and in a later log check whether those spots improved.

How to read landings:
- After a shift down, sharp = stopped short and flat = overshot.
- After a shift up, sharp = overshot and flat = fell short.
- A consistent sign on the same note is a habit; scattered signs point to an unstable hand frame.
- Notes played coming down tend to run sharp (descending whole steps too narrow). Compare ascCents and descCents.
- 10¢ is roughly 1–2 mm of finger movement in 3rd–5th position.
- In tempo runs, shifted notes arriving later than the others means the shift starts too late. Missed notes plus a low score mean the tempo is too fast; accuracy should come before speed.
`;

  // A drill pack's next drill. Nothing is locked: a miss stays on the drill, a pass moves on to the next drill in the
  // pack's order that's still short of 🥇 (so each lap through the pack aims one medal higher), and a drill picked by
  // hand is where it carries on from. ids: the pack's drill ids in order; best: id → best medal (0–3); selected: the
  // drill selected now; last: the pack's last run { id, score, tier } or null.
  // `skip`: a drill to move on from (the results' Move on), so the next one short of 🥇 after it, even after a miss
  function packNext(ids, best, selected, last, pass, skip) {
    const b = (id) => best[id] || 0;
    if (!skip && last && last.id === selected && last.score < pass) return { id: selected, tier: last.tier, again: true };
    const i = Math.max(0, ids.indexOf(selected)), from = skip ? ids.indexOf(skip) + 1 : last && last.id === selected ? i + 1 : i;
    for (let k = 0; k < ids.length; k++) { const id = ids[(from + k) % ids.length]; if (id !== skip && b(id) < 3) return { id, tier: b(id) + 1 }; }
    return { id: ids[i], tier: 3, done: true };
  }

  const api = { FORMAT, REPORT_FORMAT, FORMAT_DOC, parseNote, noteText, midiText, parseImport, validateDrill, toExercise, fromSequence, slug, extractJSON, packNext };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DrillIO = api;
})(this);
