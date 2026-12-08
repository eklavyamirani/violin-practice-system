// What the verification tool (demo/runner/verify.mjs) gets from the violin kit: scripted playing from a line of
// notes, and named probes, so a check can read the app's state without knowing its internals. The contract is
// demo/CONTRACT.md, "Verification".
import { parseNotes, writePassage } from "./audio/notes.mjs";

// Each probe is one JavaScript expression evaluated in the app's page; it must return JSON.
const probes = {
  drill: {
    about: "The selected drill: its id, label, notes and tolerance in cents.",
    expr: `(() => { const ex = exById(DB.selected); return ex ? { id: ex.id, label: drillLabel(ex), notes: ex.notes.map((n) => noteName(n.midi)), midi: ex.notes.map((n) => n.midi), tolerance: drillTol(ex), view: DB.settings.view } : null; })()`,
  },
  drills: {
    about: "Every drill on offer now: id, label, and whether it has a Watch line. Choose one with eval 'selectEx(\"<id>\")'.",
    expr: `EXERCISES.filter((e) => !e.hunt && !e.rhythm && e.notes.length).map((e) => ({ id: e.id, label: drillLabel(e), watch: !!Fix.watchOut(e.notes, DB.notes) }))`,
  },
  watch: {
    about: "The Watch line of the selected drill: shown or not, its text, the note it names, the note before it (for a progression) and its buttons.",
    expr: `(() => { const ex = exById(DB.selected), w = ex && Fix.watchOut(ex.notes, DB.notes), a = w && Fix.approach(ex.notes, w.it), el = document.querySelector("#watchOut"), chip = document.querySelector("#path .chip.watch");
      return { shown: !el.hidden, text: el.hidden ? "" : el.innerText, chip: chip ? chip.innerText : null,
        target: w ? { note: noteName(w.it.midi), midi: w.it.midi, string: w.it.string, finger: w.it.finger, averageCents: Math.round(w.avg), landings: w.n } : null,
        from: a ? { note: noteName(a.midi), midi: a.midi } : null, buttons: [...el.querySelectorAll("button")].map((b) => "#" + b.id) }; })()`,
  },
  fix: {
    about: "The fix that is running, or null: kind, phase (play, quiet, break, done), the note the screen is on, sets and clean tries, every try so far.",
    expr: `fix && { kind: fix.kind, phase: fix.phase, step: fix.step, showing: ((s) => (s ? noteName(s.it.midi) : null))(Fix.showing(fix, smooth)), cleanInARow: fix.set, sets: fix.sets, count: fix.count,
      tries: fix.reps.length, clean: Fix.clean(fix), misses: Fix.misses(fix), breakWhy: fix.breakWhy || null, reps: fix.reps }`,
  },
  screen: {
    about: "What the practice screen says now: the big note card and the fingering under it, the tuner (cents and direction), the Fix panel's instruction, and the note the app hears.",
    expr: `({ card: document.querySelector("#bigNote").innerText.replace(/\\s+/g, ""), fingering: (document.querySelector("#fing .big") || {}).innerText || "", cents: document.querySelector("#cents").innerText, tuner: document.querySelector("#dir").innerText,
      line: (document.querySelector("#fxDo") || {}).innerText || "", hears: smooth === null ? null : noteName(Math.round(smooth)) })`,
  },
  hears: {
    about: "The pitch the app hears now (null in silence): nearest note and how many cents off it.",
    expr: `smooth === null ? null : { note: noteName(Math.round(smooth)), midi: Math.round(smooth), cents: Math.round((smooth - Math.round(smooth)) * 100) }`,
  },
  fixes: {
    about: "The log of finished fixes on this device, newest first (what the practice log's fixes section is made from).",
    expr: `DB.fixes`,
  },
  settings: { about: "This device's settings (view, mode, fixSet, ...).", expr: `DB.settings` },
  progress: {
    about: "A fingerprint of everything practice changes (note history, XP, medals, path, practice log, runs), to show a step left it alone.",
    expr: `(() => { const s = JSON.stringify({ notes: DB.notes, xp: DB.xp, ex: DB.ex, path: DB.path, runs: DB.runs, days: DB.days }); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return { fingerprint: (h >>> 0).toString(16), xp: DB.xp, notes: Object.keys(DB.notes).length, log: DB.log.length, sessions: DB.sessions.length, fixes: DB.fixes.length }; })()`,
  },
};

export default {
  probes,
  /** Make scripted playing. Give `notes` (the notation in audioHelp) or `passage` (glides.mjs's format, or { passage, gap, tail }). */
  audio({ notes, passage, leadIn = 0.3, file }) {
    const extra = passage && !Array.isArray(passage) ? passage : {};
    const list = notes !== undefined ? parseNotes(notes) : Array.isArray(passage) ? passage : passage.passage;
    return writePassage(file, list, { leadIn, ...(extra.gap !== undefined ? { gap: extra.gap } : {}), ...(extra.tail !== undefined ? { tail: extra.tail } : {}) });
  },
  audioHelp: `The violin kit's notation for --notes (violin-like notes, made in the session, never a recording of anyone):
  E4:1.6 F#4+2:2 r:0.6      E4 for 1.6 s, F♯4 two cents sharp for 2 s, then 0.6 s of silence
  3x(E4 F#4-30:0.8 r)       the group three times
  A note: letter, optional # or b, octave (A4 = 440 Hz), optional +cents or -cents, optional :seconds (0.75).
  m66 is MIDI note 66. r or rest is silence (0.6 s). Notes are 0.08 s apart, so each is a new bow stroke.
--passage takes the kit's passage format as JSON, for what the notation cannot say:
  '[{"midi":66,"path":[[0,20],[100,20],[180,0]],"sec":0.8},{"rest":0.6}]'      lands 20¢ sharp, slides in tune by 0.18 s
  '{"gap":0,"passage":[{"midi":64,"path":[[0,0],[1200,0],[1215,202]],"sec":3.5}]}'   slurred: one bow, no gap`,
};
