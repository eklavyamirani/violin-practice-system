// node --test test/  (with TZ set: the fixture's times are local)
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../tools.mjs";
import { fixture, NOW, DRILL } from "./fixture.mjs";

test("overview counts what was synced and names what isn't", () => {
  const o = T.overview(fixture(), NOW);
  assert.equal(o.lastPractice, "2026-12-12 17:10");
  assert.equal(o.kept.runsInPracticeLog, 3);
  assert.equal(o.myDrills, 1);
  assert.equal(o.latestPiece.title, "Witches' Dance");
  assert.match(o.note, /recordings .* can't be heard/);
});

test("an empty or missing doc reads as no data, not an error", () => {
  for (const doc of [null, {}]) {
    assert.equal(T.overview(doc, NOW).hasData, false);
    assert.deepEqual(T.recentSessions(doc).sessions, []);
    assert.equal(T.practicePlan(doc, { now: NOW }).plan, null);
    assert.equal(T.drillReport(doc, { drill: "x" }).found, false);
    assert.equal(T.practiceLog(doc, { range: "all", now: NOW }).format, "fingerboard-coach/practice-log@1");
  }
});

test("recent sessions split at a 45-minute gap, newest first, with coach notes", () => {
  const { sessions } = T.recentSessions(fixture(), { limit: 5 });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].start, "2026-12-12 17:05");
  assert.equal(sessions[0].runs.length, 2);
  assert.match(sessions[0].runs[1].coachNotes[0], /24¢ sharp/);
});

test("the practice log is the app's own export, with the imported drill's before/after", () => {
  const log = T.practiceLog(fixture(), { range: "30", now: NOW });
  assert.equal(log.format, "fingerboard-coach/practice-log@1");
  assert.equal(log.claudeDrills[0].title, "Bb approach on the A string");
  assert.equal(log.claudeDrills[0].source, "imported");
});

test("coach notes come from drill runs and pieces, newest first, and filter by name", () => {
  const all = T.coachNotes(fixture(), { days: 14, now: NOW });
  assert.deepEqual(all.entries.map((e) => e.source), ["drill", "drill", "piece", "drill"]);
  assert.equal(T.coachNotes(fixture(), { days: 14, drill: "witches", now: NOW }).entries.length, 1);
  assert.equal(T.coachNotes(fixture(), { days: 2, now: NOW }).entries.length, 3);
});

test("drills and the drill report", () => {
  const l = T.listDrills(fixture());
  assert.equal(l.myDrills[0].medal, "Bronze (±25¢)");
  assert.equal(l.myDrills[0].lastRun.date, "2026-12-12 17:10");
  const r = T.drillReport(fixture(), { drill: "Bb approach on the A string" });
  assert.equal(r.found, true);
  assert.equal(r.runs.length, 3);
  assert.deepEqual(r.noteTrends.find((n) => n.note === "Bb4"), { note: "Bb4", string: "A", avgCents: 28.7, inTuneRate: 0, landings: 6, wrongNotes: 1 });
  assert.equal(T.drillReport(fixture(), { drill: "bb approach" }).found, true);
  assert.deepEqual(T.drillReport(fixture(), { drill: "nope" }).available, ["Bb approach on the A string"]);
});

test("formats are the app's own documentation", () => {
  const f = T.formats();
  assert.match(f.drillFormat, /fingerboard-coach\/drill@1/);
  assert.match(f.planFormat, /fingerboard-coach\/plan@1/);
});

test("piece reports leave out the note list unless asked", () => {
  assert.equal(T.pieceReports(fixture(), {}).reports[0].notes, undefined);
  assert.equal(T.pieceReports(fixture(), { notes: true }).reports[0].notes.length, 1);
  assert.equal(T.pieceReports(fixture(), { title: "grenadiers" }).reports.length, 0);
});

test("the plan: today's session and the calendar", () => {
  const p = T.practicePlan(fixture(), { now: NOW });
  assert.equal(p.today.day, "2026-12-12");
  assert.equal(p.today.session, "Bb");
  assert.equal(p.calendar.length, 15);
});

test("ear training: stages, degrees and recent answers", () => {
  const e = T.earTraining(fixture(), { recent: 3 });
  const s = e.pitch[0];
  assert.equal(s.started, true);
  assert.equal(s.answered, 8);
  assert.equal(s.correct, 6);
  assert.equal(s.byDegree[0].degree, "3rd");
  assert.equal(e.recent.length, 3);
  assert.equal(e.strings[0].started, false);
});

test("note history by day and fingering", () => {
  const h = T.noteHistory(fixture(), { note: "A#4", now: NOW });
  assert.equal(h.note, "Bb4");
  assert.equal(h.overall.landings, 6);
  assert.deepEqual(h.byDay.map((d) => d.day), ["2026-12-09", "2026-12-12"]);
  assert.equal(T.noteHistory(fixture(), { note: "zz", now: NOW }).found, false);
});

const NEW = { title: "Shift to 3rd on A", goal: "Land C5 from A4", notes: [{ note: "A4", string: "A", finger: 0 }, { note: "C5", string: "A", finger: 1, position: 3 }] };

test("add_drills adds and replaces by title, as the app's Import does, and changes nothing else", () => {
  const before = fixture();
  const replacement = { ...DRILL, goal: "Hear the Bb before playing it" };
  const { doc, result } = T.addDrills(before, { text: "```json\n" + JSON.stringify({ drills: [NEW, replacement] }) + "\n```" }, NOW);
  assert.deepEqual(result.added, ["Shift to 3rd on A"]);
  assert.deepEqual(result.replaced, [DRILL.title]);
  assert.equal(doc.custom.length, 2);
  assert.equal(doc.custom.find((d) => d.title === DRILL.title).goal, "Hear the Bb before playing it");
  assert.equal(doc.custom[1].format, "fingerboard-coach/drill@1", "stored normalized, like the app");
  assert.equal(doc.customMeta[DRILL.title].added, before.customMeta[DRILL.title].added, "first-added time kept");
  assert.equal(doc.customMeta[DRILL.title].updated, NOW);
  assert.deepEqual(doc.customMeta["Shift to 3rd on A"], { added: NOW, updated: NOW });
  for (const k of Object.keys(before)) if (k !== "custom" && k !== "customMeta") assert.deepEqual(doc[k], before[k], k);
  assert.equal(before.custom.length, 1, "input not mutated");
  assert.equal(T.listDrills(doc).myDrills.length, 2);
});

test("add_drills with any invalid drill adds nothing and returns the app's messages", () => {
  const bad = { title: "Bad", notes: [{ note: "H9", string: "Q", finger: 7 }] };
  const r = T.addDrills(fixture(), { text: JSON.stringify([NEW, bad]) }, NOW);
  assert.equal(r.doc, undefined);
  assert.ok(r.result.errors.length > 0);
  assert.deepEqual(r.result.added, []);
  assert.ok(T.addDrills(fixture(), { text: "not json" }, NOW).result.errors.length > 0);
});

test("add_drills on someone with no synced progress yet starts a doc with just the drill", () => {
  const { doc } = T.addDrills(null, { text: JSON.stringify(NEW) }, NOW);
  assert.deepEqual(Object.keys(doc).sort(), ["custom", "customMeta"]);
});

const PIECE = { format: "fingerboard-coach/piece@1", title: "Little Concertino", composer: "A. Nonymous", passages: [
  { title: "Opening", bars: "1–4", drills: [{ ...NEW, title: "LC 1 · bars 1–4" }, DRILL.title] }, { title: "Second phrase", drills: [{ ...NEW, title: "LC 2" }] }] };

test("add_piece saves the piece and its drills, and may use drills already there", () => {
  const before = fixture(), { doc, result } = T.addPiece(before, { text: JSON.stringify(PIECE) }, NOW);
  assert.equal(result.added, "Little Concertino");
  assert.equal(doc.works.length, 1);
  assert.deepEqual(doc.works[0].passages[0].drills, ["LC 1 · bars 1–4", DRILL.title]);
  assert.equal(doc.custom.length, 3);
  assert.equal(before.works, undefined, "input not mutated");
  for (const k of Object.keys(before)) if (k !== "custom" && k !== "customMeta") assert.deepEqual(doc[k], before[k], k);
  const again = T.addPiece(doc, { text: JSON.stringify(PIECE) }, NOW + 5);
  assert.equal(again.result.replaced, "Little Concertino");
  assert.equal(again.doc.works.length, 1);
  assert.equal(again.doc.works[0].id, doc.works[0].id);
  const bad = T.addPiece(before, { text: JSON.stringify({ ...PIECE, passages: [] }) }, NOW);
  assert.ok(bad.doc === undefined && bad.result.errors.length > 0);
});

test("get_my_pieces: where each passage stands and what comes next", () => {
  const { doc } = T.addPiece(fixture(), { text: JSON.stringify(PIECE) }, NOW);
  doc.ex["custom|c-lc-1-bars-1-4"] = { best: 2, runs: 5, rhythm: { best: 72 } };
  const [p] = T.myPieces(doc, { now: NOW }).pieces;
  assert.equal(p.passages[0].status, "clean");
  assert.equal(p.passages[0].cleanAtBpm, 72);
  assert.equal(p.passages[0].runsLast7Days, 3, "the shared drill's runs count");
  assert.equal(p.next, "Second phrase");
  assert.equal(p.passages[1].status, "new");
  assert.equal(T.overview(doc, NOW).learning[0].passagesClean, "1 of 2");
  assert.deepEqual(T.myPieces(fixture(), { now: NOW }).pieces, []);
});

test("set_practice_plan loads a plan as the app's Import does, with its drills", () => {
  const plan = { format: "fingerboard-coach/plan@1", title: "Concertino week", schedule: { days: ["Mon"], minutes: 20 }, drills: [NEW], sessions: [{ name: "One", steps: [{ drill: NEW.title, minutes: 5 }, { drill: DRILL.title, minutes: 5 }] }] };
  const { doc, result } = T.setPlan(fixture(), { text: JSON.stringify(plan) }, NOW);
  assert.equal(result.replacedPlan, "Bb week");
  assert.equal(doc.plan.title, "Concertino week");
  assert.equal(doc.plan.start, "2026-12-12");
  assert.equal(doc.plan.id, NOW);
  assert.ok(doc.custom.some((c) => c.title === NEW.title));
  assert.equal(T.practicePlan(doc, { now: NOW }).plan.title, "Concertino week");
  const bad = T.setPlan(fixture(), { text: JSON.stringify({ ...plan, sessions: [{ name: "One", steps: [{ drill: "Nope", minutes: 5 }] }] }) }, NOW);
  assert.ok(bad.doc === undefined && bad.result.errors.length > 0);
});
