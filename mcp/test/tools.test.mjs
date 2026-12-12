// node --test test/  (with TZ set: the fixture's times are local)
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../tools.mjs";
import { fixture, NOW } from "./fixture.mjs";

test("overview counts what was synced and names what isn't", () => {
  const o = T.overview(fixture(), NOW);
  assert.equal(o.lastPractice, "2026-12-12 17:10");
  assert.equal(o.kept.runsInPracticeLog, 3);
  assert.equal(o.myDrills, 1);
  assert.equal(o.latestPiece.title, "Witches' Dance");
  assert.match(o.note, /recordings .* not synced/);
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
