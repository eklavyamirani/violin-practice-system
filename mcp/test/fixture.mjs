// A small made-up progress document, built with the app's own modules where they write it.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const PracticeLog = require("../../practicelog.js");
const Ear = require("../../ear.js");

export const NOW = new Date(2026, 11, 12, 18, 0).getTime(); // 2026-12-12 18:00 local
const at = (daysAgo, h, m = 0) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime(); };

export const DRILL = {
  format: "fingerboard-coach/drill@1",
  title: "Bb approach on the A string",
  goal: "Stop landing sharp on Bb4",
  key: "G minor",
  notes: [
    { note: "A4", string: "A", finger: 0 },
    { note: "Bb4", string: "A", finger: 1, position: 1 },
    { note: "C5", string: "A", finger: 2, position: 1 },
    { note: "Bb4", string: "A", finger: 1, position: 1 },
  ],
  repeat: 2,
};

const landing = (note, string, finger, position, cents, extra = {}) =>
  ({ note, string, finger, position, cents, inTune: Math.abs(cents) <= 15, wrongNoteFirst: null, shift: null, ...extra });

function run(t, cents, coach) {
  return {
    date: new Date(t).toISOString(), mode: "flow", tolerance: 15, score: cents.filter((c) => Math.abs(c) <= 15).length / cents.length, passed: false,
    landings: [landing("A4", "A", 0, null, 1), landing("Bb4", "A", 1, 1, cents[0]), landing("C5", "A", 2, 1, cents[1]), landing("Bb4", "A", 1, 1, cents[2], { wrongNoteFirst: cents[2] > 30 ? "B4" : null })],
    coachNotes: coach,
  };
}

export function fixture() {
  const key = "custom|c-bb-approach-on-the-a-string";
  const runs = [
    run(at(0, 17, 10), [22, 4, 26], ["Bb4 (A string, finger 1, 1st) lands 24¢ sharp every time, about 3 mm too far toward the scroll."]),
    run(at(0, 17, 5), [28, 6, 35], ["Bb4 lands 31¢ sharp. You played B4 first once."]),
    run(at(3, 9, 0), [30, 2, 31], ["Bb4 lands 30¢ sharp every time."]),
  ];
  const log = runs.reduce((l, r) => PracticeLog.add(l, PracticeLog.record(key, DRILL.title, r), NOW), []);
  const notes = { "70A": { n: 6, recent: [22, 26, 28, 35, 30, 31], wrong: 1 }, "72A": { n: 3, recent: [4, 6, 2], wrong: 0 }, "69A": { n: 3, recent: [1, 1, 1], wrong: 0 } };

  const ear = { stages: {}, hist: [], strings: {} };
  const stage = Ear.STAGES[0];
  for (let i = 0; i < 8; i++) Ear.record(ear, { stage: stage.id, cents: Ear.LADDER[Ear.stateOf(ear, stage.id).lvl], off: 2, dir: 1 }, null, { ok: i % 3 !== 2, kind: "x" }, at(1, 20, i));

  return {
    xp: 420, days: { [new Date(at(0, 12)).toISOString().slice(0, 10)]: 2 }, notes, ex: { [key]: { best: 1, runs: 3, last: at(0, 17, 10), bestScore: {} } },
    sessions: [], custom: [DRILL], customMeta: { [DRILL.title]: { added: at(5, 12), updated: at(5, 12) } },
    runs: { [key]: { label: DRILL.title, key: "G minor", drill: DRILL, runs } },
    log, fixes: [], ear, path: { states: {}, session: null }, goals: {},
    pieces: [{ id: at(1, 19), audioOffset: 0.2, report: { format: "fingerboard-coach/piece-report@1", title: "Witches' Dance", date: new Date(at(1, 19)).toISOString(), key: "G minor",
      summary: { notes: 40, inTunePct: 70, avgMissCents: 14, meanCents: 6 }, tendencies: [{ note: "Bb4", avgCents: 22, count: 6 }], coachNotes: ["Bb4 runs sharp: +22¢ on average across 6 notes."],
      moments: [{ at: "0:12", t: 12.1, what: "Bb4 28¢ sharp" }], notes: [{ t: 0, note: "G4", durMs: 400, cents: 2 }] } }],
    plan: {
      format: "fingerboard-coach/plan@1", id: "p1", title: "Bb week", schedule: { days: ["Mon", "Wed", "Sat"], minutes: 20 },
      sessions: [{ name: "Bb", steps: [{ tune: true, minutes: 2 }, { drill: DRILL.title, minutes: 18 }] }],
    },
    planLog: {},
  };
}
