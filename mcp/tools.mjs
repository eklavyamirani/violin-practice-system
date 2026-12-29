// What Claude can read over MCP, and the changes it can make: adding drills and a piece, and
// loading a plan (DECISIONS.md, 2026-12-12 and 2026-12-21). Pure functions over the synced
// progress document (sync.js: the app's localStorage DB without its per-device keys), so the
// tests need no database. They reuse the app's own modules, so a report here is the same
// report the app's "Copy … for Claude" buttons produce.
//
// Times are the server's local time: run it with TZ set to the player's time zone, because
// the app's days (streaks, plans, "today") are local days.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const app = (name) => require(`../${name}.js`);
const PracticeLog = app("practicelog");
const DrillIO = app("drills");
const PlanIO = app("plan");
const Ear = app("ear");
const Works = app("works");

const PACK_TITLES = (() => {
  try {
    const dir = new URL("../packs/", import.meta.url);
    const index = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
    const files = (Array.isArray(index) ? index : index.packs || []).map((p) => (typeof p === "string" ? p : p.file)).filter(Boolean);
    return new Set(files.flatMap((f) => {
      const pack = JSON.parse(readFileSync(new URL(f.replace(/^.*\//, ""), dir), "utf8"));
      return (pack.drills || []).map((d) => d.title);
    }));
  } catch {
    return new Set();
  }
})();

const TIERS = [null, "Bronze (±25¢)", "Silver (±15¢)", "Gold (±10¢)"];
const DAY_MS = 86400000;
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const stamp = (t) => { const d = new Date(t); return `${dayKey(t)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r1 = (x) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);
const lower = (s) => String(s || "").toLowerCase();

// The doc with every list the app expects, so a new or partly synced doc reads as empty.
export function normalize(doc) {
  const d = structuredClone(doc || {});
  d.ear = d.ear || {};
  d.ear.stages = d.ear.stages || {};
  d.ear.hist = d.ear.hist || [];
  d.ear.strings = d.ear.strings || {};
  for (const k of ["sessions", "log", "pieces", "fixes", "custom", "works"]) if (!Array.isArray(d[k])) d[k] = [];
  for (const k of ["notes", "ex", "days", "runs", "customMeta", "planLog", "goals"]) if (!d[k] || typeof d[k] !== "object") d[k] = {};
  // Progress from before the practice log existed: start it from the per-drill reports, as the app does
  if (!d.log.length && Object.keys(d.runs).length) d.log = PracticeLog.backfill(d.runs, Date.now());
  return d;
}

const recKey = (exId) => (exId.startsWith("c-") ? "custom|" : exId.startsWith("n:") ? "path|" : "") + exId;
const customKey = (d) => recKey(DrillIO.toExercise(d).id);
const medalOf = (rec) => (rec && rec.best ? TIERS[rec.best] : "none");
const landingsOf = (rec) => rec.notes.map((a) => ({ note: a[0], string: a[1], finger: a[2], position: a[3], cents: a[4], inTune: !!a[5], wrongNoteFirst: a[6], shift: a[7] }));
const avgAbs = (ls) => r1(mean(ls.filter((l) => l.cents !== null && l.cents !== undefined).map((l) => Math.abs(l.cents))));

const recOf = (d) => (title) => d.ex[`custom|${Works.drillId(title)}`];

function streak(days, now) {
  const d = new Date(now);
  if (!days[dayKey(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------------------------------------------------------------- get_overview
export function overview(doc, now) {
  const d = normalize(doc);
  const last = Math.max(0, ...d.log.map((r) => r.t), ...d.sessions.map((s) => s.t || 0));
  const daysIn = (n) => Object.keys(d.days).filter((k) => k > dayKey(now - n * DAY_MS)).length;
  const earStarted = Ear.STAGES.filter((s) => d.ear.stages[s.id] && d.ear.stages[s.id].n).length;
  return {
    hasData: last > 0 || d.custom.length > 0 || !!d.plan,
    lastPractice: last ? stamp(last) : null,
    practiceDays: { last7: daysIn(7), last30: daysIn(30), streak: streak(d.days, now) },
    xp: d.xp || 0,
    kept: {
      runsInPracticeLog: d.log.length,
      practiceLogCovers: d.log.length ? `${dayKey(Math.min(...d.log.map((r) => r.t)))} to ${dayKey(last)}` : null,
      drillReports: Object.keys(d.runs).length,
      pieceRecordings: d.pieces.length,
      fixSessions: d.fixes.length,
    },
    myDrills: d.custom.length,
    plan: d.plan ? { title: d.plan.title, goal: d.plan.goal || null, schedule: d.plan.schedule } : null,
    learning: d.works.map((w) => { const p = Works.progress(w, recOf(d)); return { title: w.title, composer: w.composer || null, passagesClean: `${p.clean} of ${p.total}` }; }),
    latestPiece: d.pieces[0] ? { title: d.pieces[0].report.title, date: stamp(Date.parse(d.pieces[0].report.date)) } : null,
    earTraining: { pitchStagesStarted: earStarted, questionsAnswered: d.ear.hist.length },
    note: "Everything here is what the app has synced from the player's devices. The recordings themselves (pieces, and the violin notes for ear training) can't be heard through this connector.",
  };
}

// ---------------------------------------------------------- get_recent_sessions
// Runs grouped into practice sessions the way the app does (a gap over 45 minutes starts a new one).
export function recentSessions(doc, { limit = 10 } = {}) {
  const d = normalize(doc);
  const sessions = PracticeLog.sessions(d.log).reverse().slice(0, limit);
  return {
    howToRead: "Newest session first, runs in the order played. score = share of notes in tune within the run's tolerance (±cents). avgAbsCents = average distance from in tune where each note first landed. coachNotes = the app's own feedback after the run.",
    sessions: sessions.map((runs) => ({
      start: stamp(runs[0].t),
      minutes: Math.max(1, Math.round((runs[runs.length - 1].t - runs[0].t) / 60000)),
      runs: runs.map((r) => ({
        time: stamp(r.t), drill: r.label, mode: r.mode, toleranceCents: r.tol, score: r.score, passed: r.passed,
        ...(r.bpm ? { bpm: r.bpm } : {}), notes: r.notes.length, avgAbsCents: avgAbs(landingsOf(r)),
        ...(r.coach ? { coachNotes: r.coach } : {}),
      })),
    })),
  };
}

// ----------------------------------------------------------- get_practice_log
// The app's "Copy practice log for Claude" (My drills), built the same way.
export function practiceLog(doc, { range = "7", detail, now }) {
  const d = normalize(doc);
  const customs = d.custom.flatMap((c) => {
    let ex;
    try { ex = DrillIO.toExercise(c); } catch { return []; }
    const seen = new Set();
    const spots = ex.notes.filter((n) => n.label && !seen.has(n.midi + n.string) && seen.add(n.midi + n.string)).map((n) => ({ note: DrillIO.noteText(n), string: n.string }));
    return [{ key: recKey(ex.id), title: c.title, goal: c.goal || null, source: PACK_TITLES.has(c.title) ? "drill pack" : "imported", added: (d.customMeta[c.title] || {}).added || null, spots }];
  });
  const pieces = d.pieces.map((x) => ({ t: Date.parse(x.report.date), title: x.report.title, key: x.report.key, summary: x.report.summary }));
  return PracticeLog.build(d.log, range, { now, a4: (d.settings || {}).a4 || 440, customs, pieces, fixes: d.fixes, detail });
}

// ------------------------------------------------------------- get_coach_notes
export function coachNotes(doc, { days = 14, drill, now }) {
  const d = normalize(doc), since = now - days * DAY_MS, q = lower(drill);
  const drills = d.log
    .filter((r) => r.t >= since && r.coach && r.coach.length && (!q || lower(r.label).includes(q)))
    .map((r) => ({ when: stamp(r.t), source: "drill", drill: r.label, mode: r.mode, score: r.score, coachNotes: r.coach }));
  const pieces = d.pieces
    .map((p) => ({ t: Date.parse(p.report.date), p }))
    .filter(({ t, p }) => t >= since && (!q || lower(p.report.title).includes(q)))
    .map(({ t, p }) => ({ when: stamp(t), source: "piece", piece: p.report.title || "(untitled)", inTunePct: (p.report.summary || {}).inTunePct, coachNotes: p.report.coachNotes || [] }));
  const all = [...drills, ...pieces].sort((a, b) => (a.when < b.when ? 1 : -1));
  return {
    days, entries: all.slice(0, 150), more: Math.max(0, all.length - 150),
    howToRead: "The app's coach notes after each drill run and each piece recording, newest first. Repeated notes about the same note, finger or shift across runs point to a habit worth a drill.",
  };
}

// ------------------------------------------------------------------ list_drills
export function listDrills(doc) {
  const d = normalize(doc);
  const lastRun = (key) => {
    const r = d.log.find((x) => x.key === key) || null;
    return r ? { date: stamp(r.t), score: r.score, mode: r.mode } : null;
  };
  const mine = d.custom.map((c) => {
    let ex = null;
    try { ex = DrillIO.toExercise(c); } catch { /* an invalid drill is listed without its shape */ }
    const key = ex ? recKey(ex.id) : null, rec = key ? d.ex[key] : null;
    return {
      title: c.title, goal: c.goal || null, source: PACK_TITLES.has(c.title) ? "drill pack" : "imported",
      added: (d.customMeta[c.title] || {}).added ? dayKey(d.customMeta[c.title].added) : null,
      shape: ex ? ex.frame : null, medal: medalOf(rec), runs: (rec && rec.runs) || 0, lastRun: key ? lastRun(key) : null,
    };
  });
  const others = Object.entries(d.runs).filter(([k]) => !k.startsWith("custom|")).map(([k, e]) => ({
    drill: e.label, key: e.key || null, medal: medalOf(d.ex[k]), runsKept: (e.runs || []).length, lastRun: lastRun(k),
  }));
  return { myDrills: mine, otherDrillsWithReports: others, howToRead: "myDrills: drills imported into My drills (from Claude or a drill pack). otherDrillsWithReports: built-in scale and Path drills that have a kept report. Pass a title to get_drill_report." };
}

// ------------------------------------------------------------- get_drill_report
// The app's per-drill "Copy report" (drills.js REPORT_FORMAT): last 5 runs note by note, with coach notes.
export function drillReport(doc, { drill }) {
  const d = normalize(doc), q = lower(drill).trim();
  const keys = Object.keys(d.runs);
  const byCustom = d.custom.find((c) => lower(c.title) === q);
  let key = keys.find((k) => lower(k) === q)
    || (byCustom && (() => { try { return customKey(byCustom); } catch { return null; } })())
    || keys.find((k) => lower(d.runs[k].label) === q)
    || keys.find((k) => lower(d.runs[k].label).includes(q));
  if (!key || !d.runs[key]) {
    return { found: false, drill, available: keys.map((k) => d.runs[k].label), hint: "No kept report matches. Use one of the names in available, or list_drills." };
  }
  const entry = d.runs[key], rec = d.ex[key] || {};
  const seen = new Map();
  for (const l of entry.runs.flatMap((r) => r.landings || [])) {
    let midi;
    try { midi = DrillIO.parseNote(l.note).midi; } catch { continue; }
    const k = midi + l.string;
    if (seen.has(k)) continue;
    const s = d.notes[k], r = s && s.recent && s.recent.length ? s.recent : null;
    seen.set(k, { note: l.note, string: l.string, avgCents: r ? r1(mean(r)) : null, inTuneRate: r ? Math.round((r.filter((c) => Math.abs(c) <= 15).length / r.length) * 100) / 100 : null, landings: s ? s.n : 0, wrongNotes: s ? s.wrong : 0 });
  }
  return {
    found: true,
    format: DrillIO.REPORT_FORMAT,
    howToRead: "cents = where the finger first touched down, before any correction (+ sharp, − flat); fixCents = how far it was then slid or adjusted toward in tune (only when 15¢ or more); tries = Place mode tries until a clean placement (the first try is scored). After a shift down, sharp = stopped short; after a shift up, sharp = overshot. In tempo runs, timingMs = + late / − early against the click as heard. Full format: get_formats.",
    drill: entry.drill || null,
    context: { drill: entry.label, key: entry.key, a4: (d.settings || {}).a4 || 440, medal: medalOf(rec), totalRuns: rec.runs || entry.runs.length },
    runs: entry.runs,
    noteTrends: [...seen.values()],
  };
}

// ------------------------------------------------------------------ get_formats
export function formats() {
  return { drillFormat: DrillIO.FORMAT_DOC, pieceFormat: Works.FORMAT_DOC, planFormat: PlanIO.FORMAT_DOC, howToUse: "Add a drill with add_drills, a piece with add_piece, and load a plan with set_practice_plan. The player can also paste any of them in the app: My drills → Import, My drills → Add a piece, and the Plan tab → Import." };
}

// ------------------------------------------------------------ add_drills
// The app's My drills → Import (index.html importDrills / addCustomDrill): DrillIO.parseImport
// validates the text exactly as the app does, any error means nothing is added, and each drill
// replaces the one with the same title or is added, with customMeta's added/updated times.
// Works on the raw document (not normalize's copy), so nothing else in it changes. Returns
// { doc } to save, or no doc when nothing changes, and { result } for Claude.
export function addDrills(doc, { text }, now) {
  const r = DrillIO.parseImport(text);
  if (r.errors.length) {
    return { result: { added: [], replaced: [], errors: r.errors, warnings: r.warnings, note: "Nothing was added. Fix the errors (get_formats has the drill format) and call add_drills again." } };
  }
  const d = structuredClone(doc && typeof doc === "object" ? doc : {});
  if (!Array.isArray(d.custom)) d.custom = [];
  if (!d.customMeta || typeof d.customMeta !== "object" || Array.isArray(d.customMeta)) d.customMeta = {};
  const added = [], replaced = [];
  for (const drill of r.drills) {
    const i = d.custom.findIndex((c) => c && c.title === drill.title);
    if (i >= 0) { d.custom[i] = drill; replaced.push(drill.title); } else { d.custom.push(drill); added.push(drill.title); }
    d.customMeta[drill.title] = { added: (d.customMeta[drill.title] || {}).added || now, updated: now };
  }
  return {
    doc: d,
    result: { added, replaced, warnings: r.warnings, note: "Saved to the player's synced progress. The drills appear in My drills on each device at its next sync (on opening the app, or a few seconds after practising)." },
  };
}

const SYNCED = "on each device at its next sync (on opening the app, or a few seconds after practising)";
const REFUSED = (what, tool) => `Nothing was changed. Fix the errors (get_formats has the ${what} format) and call ${tool} again.`;
const titlesOf = (doc) => (doc && Array.isArray(doc.custom) ? doc.custom : []).filter((c) => c && c.title).map((c) => c.title);

// ------------------------------------------------------------- add_piece
// The app's My drills → Add a piece (works.js), on the raw document like addDrills.
export function addPiece(doc, { text }, now) {
  const r = Works.parseImport(text, { known: titlesOf(doc) });
  if (r.errors.length) return { result: { errors: r.errors, warnings: r.warnings, note: REFUSED("piece", "add_piece") } };
  const d = structuredClone(doc && typeof doc === "object" ? doc : {}), { work, replaced } = Works.install(d, r, now);
  return { doc: d, result: { [replaced ? "replaced" : "added"]: work.title, passages: work.passages.map((p) => ({ title: p.title, bars: p.bars || null, drills: p.drills })), warnings: r.warnings, note: `Saved. The piece appears under My piece on the Practice tab ${SYNCED}.` } };
}

// ----------------------------------------------------- set_practice_plan
// The app's Plan tab → Import (index.html importPlan).
export function setPlan(doc, { text }, now) {
  const r = PlanIO.parseImport(text, { knownDrills: titlesOf(doc) });
  if (r.errors.length) return { result: { errors: r.errors, warnings: r.warnings, note: REFUSED("plan", "set_practice_plan") } };
  const before = doc && doc.plan ? doc.plan.title : null;
  const added = r.drills.length ? addDrills(doc, { text: JSON.stringify(r.drills) }, now) : null;
  if (added && !added.doc) return { result: { errors: added.result.errors, warnings: r.warnings, note: REFUSED("plan", "set_practice_plan") } };
  const d = added ? added.doc : structuredClone(doc && typeof doc === "object" ? doc : {});
  d.plan = { ...r.plan, start: r.plan.start || dayKey(now), id: now };
  return { doc: d, result: { plan: d.plan.title, starts: d.plan.start, replacedPlan: before, drillsSaved: r.drills.map((x) => x.title), warnings: r.warnings, note: `Saved. The plan appears ${SYNCED}.` } };
}

// --------------------------------------------------------- get_my_pieces
export function myPieces(doc, { title, now }) {
  const d = normalize(doc), q = lower(title), rec = recOf(d);
  const pieces = d.works.filter((w) => !q || lower(w.title).includes(q)).map((w) => {
    const p = Works.progress(w, rec), next = w.passages.findIndex((_, i) => p.passages[i].status !== "clean");
    return {
      title: w.title, composer: w.composer || null, key: w.key || null, goal: w.goal || null, source: w.source || null, added: dayKey(w.added), passagesClean: `${p.clean} of ${p.total}`,
      next: next < 0 ? "every passage is clean: time for a run-through (Piece tab), then a higher medal or tempo" : w.passages[next].title,
      passages: w.passages.map((x, i) => {
        const keys = x.drills.map((t) => `custom|${Works.drillId(t)}`), runs = d.log.filter((r) => keys.includes(r.key)), last = Math.max(0, ...runs.map((r) => r.t));
        return {
          title: x.title, bars: x.bars || null, goal: x.goal || null, status: p.passages[i].status, cleanAtBpm: p.passages[i].bpm || null, lastPractised: last ? stamp(last) : null, runsLast7Days: runs.filter((r) => r.t > now - 7 * DAY_MS).length,
          drills: x.drills.map((t) => ({ title: t, medal: medalOf(rec(t)), runs: (rec(t) || {}).runs || 0 })),
        };
      }),
    };
  });
  return { pieces, howToRead: "Passages in the order of the piece; the first drill of each is the passage as written, any others take a hard spot apart. new = not played yet, working = played, clean = every drill has a medal. Pass a drill's title to get_drill_report for its notes. No pieces: offer to add one (add_piece)." };
}

// ------------------------------------------------------------ get_piece_reports
export function pieceReports(doc, { title, limit = 3, notes = false }) {
  const d = normalize(doc), q = lower(title);
  const list = d.pieces.filter((p) => !q || lower(p.report.title).includes(q)).slice(0, limit);
  return {
    titles: [...new Set(d.pieces.map((p) => p.report.title || "(untitled)"))],
    reports: list.map((p) => (notes ? p.report : { ...p.report, notes: undefined, notesOmitted: (p.report.notes || []).length })),
    note: "The app keeps the last 10 recordings' reports. The audio can't be heard through this connector: the player can hear an earlier one and then the latest with Then and now on the Piece tab.",
  };
}

// ----------------------------------------------------------- get_practice_plan
export function practicePlan(doc, { now }) {
  const d = normalize(doc);
  if (!d.plan) return { plan: null, note: "No practice plan is loaded. Plans are written in the plan format (get_formats) and imported in the Plan tab." };
  const today = dayKey(now), si = PlanIO.sessionIndex(d.plan, d.planLog, today);
  return {
    plan: d.plan,
    today: { day: today, practiceDay: PlanIO.isPracticeDay(d.plan, today), session: d.plan.sessions[si] ? d.plan.sessions[si].name : null, done: PlanIO.dayDone(d.plan, d.planLog, today) },
    streak: PlanIO.streak(d.plan, d.planLog, today),
    calendar: PlanIO.calendar(d.plan, d.planLog, today),
    days: PlanIO.reportDays(d.plan, d.planLog, today),
  };
}

// ------------------------------------------------------------ get_ear_training
export function earTraining(doc, { recent = 30 } = {}) {
  const d = normalize(doc), ear = d.ear;
  const pitch = Ear.STAGES.map((s) => {
    const st = ear.stages[s.id];
    if (!st || !st.n) return { stage: s.title, notes: s.sub, started: false };
    const byDegree = Object.entries(st.deg || {}).filter(([k]) => k !== "clean").map(([deg, v]) => ({
      degree: Ear.DEGREES[+deg] || deg,
      ...(v.s ? { sharpHeard: `${v.s[0]}/${v.s[1]}` } : {}), ...(v.f ? { flatHeard: `${v.f[0]}/${v.f[1]}` } : {}),
    }));
    const medal = Ear.medalOf(st.best);
    return {
      stage: s.title, notes: s.sub, started: true, answered: st.n, correct: st.ok,
      nowAtCents: Ear.LADDER[st.lvl], hearsDownToCents: Ear.threshold(st), bestCents: st.best, medal: medal ? `${medal.icon} ±${medal.cents}¢` : null,
      byDegree, ...(st.deg && st.deg.clean ? { allInTuneHeard: `${st.deg.clean[0]}/${st.deg.clean[1]}` } : {}),
    };
  });
  const strings = Ear.STRING_STAGES.map((s) => {
    const st = ear.strings[s.id];
    if (!st || !st.n) return { stage: s.title, notes: s.sub, started: false };
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    return {
      stage: s.title, notes: s.sub, started: true, answered: st.n, correct: st.ok, medal: ["none", "🥉", "🥈", "🥇"][Ear.strMedal(st)],
      last10Compare: st.cmp.length ? `${sum(st.cmp.slice(-10))}/${st.cmp.slice(-10).length}` : null,
      last20Name: st.nm.length ? `${sum(st.nm.slice(-20))}/${st.nm.slice(-20).length}` : null,
      byNote: Object.entries(st.notes || {}).map(([midi, [ok, n]]) => ({ note: DrillIO.midiText(+midi), right: ok, of: n })),
    };
  });
  const stageTitle = (id) => (Ear.STAGES.find((s) => s.id === id) || Ear.STRING_STAGES.find((s) => s.id === id) || { title: id }).title;
  return {
    howToRead: "Flat or sharp (pitch): the player hears a scale and says which note was off and which way. nowAtCents is how far off the wrong note is now (a 2-down/1-up staircase); hearsDownToCents is where they can hear it, the mean of the last turning points. byDegree: right/asked for each scale degree played sharp or flat. Which string: the same note on two strings, from recordings of the player's own violin; medals 🥉 8 of 10 told apart, 🥈 14 of 20 named, 🥇 18 of 20 named.",
    pitch, strings,
    recent: ear.hist.slice(0, recent).map((h) => (h.k === "str"
      ? { when: stamp(h.t), quiz: "which string", stage: stageTitle(h.st), note: DrillIO.midiText(h.midi), mode: h.mode, right: h.ok }
      : { when: stamp(h.t), quiz: "flat or sharp", stage: stageTitle(h.st), cents: h.c, offDegree: h.off === null ? "none (all in tune)" : Ear.DEGREES[h.off], direction: h.dir > 0 ? "sharp" : h.dir < 0 ? "flat" : null, right: h.ok })),
    recordings: "The recordings of the player's violin used by these quizzes can't be listed or heard through this connector.",
  };
}

// ------------------------------------------------------------ get_note_history
export function noteHistory(doc, { note, string, days = 90, now }) {
  const d = normalize(doc);
  let midi;
  try { midi = DrillIO.parseNote(note).midi; } catch { return { found: false, note, hint: "Write the note like F#4, Bb3 or C6." }; }
  const s = string ? String(string).toUpperCase() : null, since = now - days * DAY_MS;
  const rows = [];
  for (const r of d.log) {
    if (r.t < since) continue;
    for (const l of landingsOf(r)) {
      let m;
      try { m = DrillIO.parseNote(l.note).midi; } catch { continue; }
      if (m === midi && (!s || l.string === s)) rows.push({ t: r.t, drill: r.label, ...l });
    }
  }
  const strings = [...new Set(rows.map((x) => x.string))];
  const byDay = new Map();
  for (const x of rows) { const k = dayKey(x.t); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(x); }
  const summarize = (xs) => {
    const heard = xs.filter((x) => x.cents !== null && x.cents !== undefined);
    return { landings: xs.length, avgCents: r1(mean(heard.map((x) => x.cents))), avgAbsCents: r1(mean(heard.map((x) => Math.abs(x.cents)))),
      inTuneRate: xs.length ? Math.round((xs.filter((x) => x.inTune).length / xs.length) * 100) / 100 : null,
      wrongNoteFirst: xs.filter((x) => x.wrongNoteFirst).length };
  };
  return {
    found: rows.length > 0, note: DrillIO.midiText(midi), strings, days,
    overall: summarize(rows),
    last20: Object.fromEntries((s ? [s] : ["G", "D", "A", "E"]).map((st) => [st, d.notes[midi + st]]).filter(([, v]) => v && v.recent && v.recent.length)
      .map(([st, v]) => [st, { avgCents: r1(mean(v.recent)), landingsEver: v.n, wrongNotes: v.wrong }])),
    byDay: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, xs]) => ({ day, ...summarize(xs), drills: [...new Set(xs.map((x) => x.drill))] })),
    byFingering: Object.fromEntries([...new Set(rows.map((x) => `${x.string} string, finger ${x.finger}, ${x.position ? `position ${x.position}` : "open"}`))]
      .map((k) => [k, summarize(rows.filter((x) => `${x.string} string, finger ${x.finger}, ${x.position ? `position ${x.position}` : "open"}` === k))])),
    howToRead: "Every landing of this note in the practice log (up to 90 days, across all drills). cents: where the finger first touched down (+ sharp, − flat).",
  };
}
