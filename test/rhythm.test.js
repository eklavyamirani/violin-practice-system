// Run: node test/rhythm.test.js — rhythm drills: format, lining a performance up with the written rhythm, and coaching.
const D = require("../drills.js");
const P = require("../piece.js");
const R = require("../rhythm.js");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };
let seed = 11;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---------- Format ----------
// Every pack in packs/ is listed in packs/index.json and imports cleanly, as the app's Import box would take it
const fs = require("fs"), path = require("path");
const PACK_DIR = path.join(__dirname, "..", "packs");
const listed = JSON.parse(fs.readFileSync(path.join(PACK_DIR, "index.json"), "utf8"));
const onDisk = fs.readdirSync(PACK_DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
check("every pack file is listed in packs/index.json", onDisk.sort().join() === [...listed].sort().join(), { listed, onDisk });
const packs = listed.map((f) => JSON.parse(fs.readFileSync(path.join(PACK_DIR, f), "utf8")));
check("pack ids unique", new Set(packs.map((p) => p.id)).size === packs.length);
for (const p of packs) {
  const r = D.parseImport(JSON.stringify(p));
  check(`pack ${p.id} imports cleanly`, p.title && p.blurb && r.errors.length === 0 && r.warnings.length === 0 && r.drills.length === p.drills.length, { e: r.errors, w: r.warnings });
}
const pack = packs.find((p) => p.id === "grenadiers-10-21");
const imp = D.parseImport(JSON.stringify(pack));
const exs = imp.drills.map(D.toExercise);
for (const ex of exs) {
  const bars = ex.rhythm.total / 4;
  check(`${ex.name}: whole bars`, Number.isInteger(bars), ex.rhythm.total);
  check(`${ex.name}: notes laid out in time`, ex.notes.every((n, i) => i === 0 || Math.abs(n.at - (ex.notes[i - 1].at + ex.notes[i - 1].beats)) < 1e-9), ex.notes.map((n) => n.at));
}
check("bars 10–21 is 12 bars", exs[7].rhythm.total === 48 && exs[7].frame.includes("12 bars"), exs[7].frame);
check("repeat expands the rhythm", exs[0].notes.length === 12 && exs[0].rhythm.total === 12 && exs[0].notes[11].at === 11.5, exs[0].notes.map((n) => n.at));

const n = (note, string, finger, beats, position) => ({ note, string, finger, beats, ...(position ? { position } : {}) });
const rest = D.toExercise(D.parseImport(JSON.stringify({ title: "pickup", notes: [{ rest: 3 }, n("A4", "A", 0, 1), n("D5", "A", 3, 2, 1), { rest: 0.5 }, n("D5", "A", 3, 0.333, 1)] })).drills[0]);
check("rests move time on", rest.notes.map((x) => x.at).join() === "3,4,6.5" && Math.abs(rest.rhythm.total - (6.5 + 1 / 3)) < 1e-9, { at: rest.notes.map((x) => x.at), total: rest.rhythm.total });
check("0.333 snaps to a triplet", Math.abs(rest.notes[2].beats - 1 / 3) < 1e-12, rest.notes[2].beats);
const norm = D.parseImport(JSON.stringify({ title: "pickup", beatsPerBar: 3, notes: [{ rest: 1 }, n("A4", "A", 0, 1), n("A4", "A", 0, 1)] })).drills[0];
check("normalize keeps beats, rests, beatsPerBar", norm.notes[0].rest === 1 && norm.notes[1].beats === 1 && norm.beatsPerBar === 3, norm);
check("repeated pitches allowed in rhythm drills", D.parseImport(JSON.stringify(norm)).errors.length === 0);
// A pickup comes before the first bar line: its places are below 0, so everything after it counts from the downbeat
const upJson = { title: "up", pickup: 0.5, notes: [n("A4", "A", 0, 0.5), n("D5", "A", 3, 1, 1), n("D5", "A", 3, 2.5, 1), n("E5", "E", 0, 0.5)] };
const upImp = D.parseImport(JSON.stringify(upJson)), up = D.toExercise(upImp.drills[0]);
check("pickup: starts before the downbeat", upImp.errors.length + upImp.warnings.length === 0 && upImp.drills[0].pickup === 0.5 && up.notes.map((x) => x.at).join() === "-0.5,0,1,3.5" && up.rhythm.total === 4 && up.rhythm.pickup === 0.5 && up.frame.includes("1 bar "), up);
check("no pickup: 0", rest.rhythm.pickup === 0 && rest.notes[0].at === 3, rest.rhythm);
check("pickup that doesn't end on a note: a warning", /first downbeat/.test(D.parseImport(JSON.stringify({ ...upJson, pickup: 0.75 })).warnings.join()));
{
  const beatMs = 1000, t0 = 4000, det = up.notes.map((x) => ({ t: t0 + 40 + x.at * beatMs, dur: x.beats * beatMs - 60, midi: x.midi, cents: 2 }));
  const s = R.score(up.notes, det, { t0, beatMs, lat: 40, tol: 25, tolMs: 100, total: 4 });
  check("pickup: heard in the count-in and on time", s.notes.every((x) => x.ok) && Math.abs(s.notes[0].onBeat + 0.5) < 1e-9, s.notes.map((x) => [x.onBeat, x.ok]));
  const early = R.score(up.notes, det.map((d, i) => (i ? d : { ...d, t: d.t - 600 })), { t0, beatMs, lat: 40, tol: 25, tolMs: 100, total: 4 });
  check("pickup: 600 ms early is early, not missing", early.notes[0].onTime === false && early.notes[0].missed === false, early.notes[0]);
  const L = R.lanes(up.notes, { total: 4, bar: 4, pickup: 0.5, clicks: 2, label: (e) => e.label, results: s.notes }), plain = R.lanes(up.notes.slice(1), { total: 4, bar: 4, clicks: 2, label: (e) => e.label });
  check("lanes: the pickup sits left of the first bar line, on “4 &”", L.head(-0.5).x === 8 && L.head(0).x > 60 && plain.head(0).x === 8 && /&amp;<\/text><line[^>]*><text[^>]*>1<\/text>/.test(L.svg), [L.head(-0.5), L.head(0)]);
}
const bad = (drill, needle) => { const r = D.parseImport(JSON.stringify(drill)); check(`error mentions ${needle}`, r.errors.some((m) => m.includes(needle)), r.errors); };
bad({ title: "x", notes: [n("A4", "A", 0, 1), { note: "D5", string: "A", finger: 3, position: 1 }] }, "every note needs beats");
bad({ title: "x", notes: [n("A4", "A", 0, 0.2), n("D5", "A", 3, 1, 1)] }, ".beats");
bad({ title: "x", upAndBack: true, notes: [n("A4", "A", 0, 1), n("D5", "A", 3, 1, 1)] }, ".upAndBack");
bad({ title: "x", notes: [{ rest: 1 }, n("A4", "A", 0, 1)] }, "at least 2 notes besides the rests");
bad({ ...upJson, pickup: 4 }, ".pickup");
bad({ ...upJson, pickup: "1" }, ".pickup");
bad({ title: "x", notes: [{ rest: 9 }, n("A4", "A", 0, 1), n("A4", "A", 0, 1)] }, ".rest");
check("plain drills still reject repeated pitches", D.parseImport(JSON.stringify({ title: "x", notes: [{ note: "A4", string: "A", finger: 0 }, { note: "A4", string: "A", finger: 0 }] })).errors.length === 1);
const docs = D.FORMAT_DOC.split("Rhythm example")[1].split("## Example")[0].split("Two bars of 6/8").map((t) => D.parseImport(t));
check("doc rhythm examples import", docs.length === 2 && docs.every((r) => r.errors.length === 0 && r.warnings.length === 0 && r.drills.length === 1), docs);
// 3/8 and 6/8: a beat is an 8th. Slurs: a note marked slur is in the same bow as the next one
const six = D.toExercise(docs[1].drills[0]);
check("6/8: two bars of six 8ths", six.rhythm.unit === 8 && six.rhythm.bar === 6 && six.rhythm.total === 12 && six.frame.includes("2 bars"), six);
check("slurs reach the notes and survive an export", [six.notes, D.fromSequence("x", six.notes).notes].every((l) => l.map((x) => (x.slur ? 1 : 0)).join("") === "110100"), six.notes);
check("a drill in quarters says nothing about it", !("beatUnit" in D.parseImport(JSON.stringify({ ...norm, beatUnit: 4 })).drills[0]) && rest.rhythm.unit === 4);
bad({ title: "x", beatUnit: 16, notes: [n("A4", "A", 0, 1), n("B4", "A", 1, 1, 1)] }, ".beatUnit");
bad({ title: "x", notes: [n("A4", "A", 0, 1), { ...n("B4", "A", 1, 1, 1), slur: true }] }, "nothing comes next");
bad({ title: "x", notes: [{ ...n("A4", "A", 0, 1), slur: true }, { rest: 1 }, n("B4", "A", 1, 1, 1)] }, "a rest comes next");
bad({ title: "x", notes: [{ ...n("A4", "A", 0, 1), slur: 1 }, n("B4", "A", 1, 1, 1)] }, "true or false");
bad({ title: "x", upAndBack: true, notes: [{ note: "A4", string: "A", finger: 0, slur: true }, { note: "B4", string: "A", finger: 1, position: 1 }] }, ".upAndBack");
check("a slur to the same note: a warning, not an error", ((r) => r.errors.length === 0 && r.warnings.length === 1)(D.parseImport(JSON.stringify({ title: "x", notes: [{ ...n("A4", "A", 0, 1), slur: true }, n("A4", "A", 0, 1)] }))));

// ---------- Scoring ----------
// Render a performance into 60 fps pitch frames: [{ midi, start, sound }] in beats. Each note fades over its last
// 40 ms (the bow slowing to change) and swells over its first 30 ms, so a repeated pitch shows as a dip in loudness.
const BEAT = 1000, T0 = 3000;
function perform(events, total) {
  const frames = [];
  for (let t = T0 - 2000; t < T0 + (total + 1) * BEAT; t += 1000 / 60) {
    const b = (t - T0) / BEAT, e = events.find((x) => b >= x.start && b < x.start + x.sound);
    if (!e) { frames.push({ t, m: null, rms: 0.004 }); continue; }
    const age = (b - e.start) * BEAT, left = (e.start + e.sound - b) * BEAT;
    const rms = e.abrupt ? 0.15 : left < 40 ? 0.03 : age < 30 ? 0.05 + (age / 30) * 0.1 : 0.15;
    frames.push({ t, m: rand() < 0.02 ? null : e.midi + (e.cents || 0) / 100 + (rand() - 0.5) * 0.04, rms });
  }
  return frames;
}
const exact = (ex, f = () => ({})) => ex.notes.map((x, i) => ({ midi: x.midi, start: x.at, sound: x.beats, ...f(x, i) }));
const run = (ex, events, o = {}) => R.score(ex.notes, P.segment(perform(events, ex.rhythm.total), { minNoteMs: 70 }), { t0: T0, beatMs: BEAT, tol: 15, tolMs: 90, holdFrac: 0.85, total: ex.rhythm.total, ...o });

// Bars 16–18: eight D5s in a row, held apart only by bow changes
const b16 = exs[5];
const clean = run(b16, exact(b16));
check("clean: every note found and ok", clean.notes.every((x) => x.ok), clean.notes.map((x) => [x.item.label, x.missed, x.timing && Math.round(x.timing), x.heldBeats && x.heldBeats.toFixed(2)]));
check("clean: dotted ratio ≈ 3", clean.summary.dotted && Math.abs(clean.summary.dotted.ratio - 3) < 0.15 && clean.summary.dotted.n === 2, clean.summary.dotted);
check("clean: no complaints", R.tips(clean.summary).every((t) => t.startsWith("✓")), R.tips(clean.summary));

// Dotted pairs played with a triplet feel: the 8th comes a third of a beat early
const trip = run(b16, exact(b16, (x, i) => {
  const prev = b16.notes[i - 1];
  if (x.beats === 0.5 && prev && prev.beats === 1.5) return { start: x.at - 1 / 6, sound: x.beats + 1 / 6 };
  if (x.beats === 1.5) return { sound: 1.5 - 1 / 6 };
  return {};
}));
check("triplet feel: ratio ≈ 2", trip.summary.dotted && Math.abs(trip.summary.dotted.ratio - 2.1) < 0.25, trip.summary.dotted);
check("triplet feel: no false alarm about long notes", !R.tips(trip.summary).some((t) => t.includes("too short") || t.includes("shrink")), R.tips(trip.summary));
check("triplet feel: coached as too even", R.tips(trip.summary).some((t) => t.includes("Dotted rhythm too even") && t.includes("“1 (2) &”")), R.tips(trip.summary));
check("triplet feel: early 8ths flagged late/early", trip.notes.filter((x) => x.beats === 0.5 && !x.onTime).length >= 2, trip.notes.map((x) => x.timing && Math.round(x.timing)));

// Half notes that fade after 1.4 beats while the next note still comes on time
const b10 = exs[2];
const fade = run(b10, exact(b10, (x) => (x.beats >= 2 ? { sound: 1.4 } : {})));
const halves = fade.summary.long.find((g) => g.beats === 2);
check("fade: half notes sounded ~1.4 beats", halves && Math.abs(halves.held - 1.4) < 0.1 && halves.cutShort === 1, fade.summary.long);
check("fade: the half note fails, its neighbours don't", fade.notes.filter((x) => !x.ok).map((x) => x.beats).join() === "2,3" || fade.notes.filter((x) => !x.ok).map((x) => x.beats).join() === "2", fade.notes.map((x) => [x.beats, x.ok, x.heldBeats.toFixed(2)]));
check("fade: coached as fading", R.tips(fade.summary).some((t) => t.includes("fade out early")), R.tips(fade.summary));

// Rushing off long notes: every half and dotted half ends 0.4 beats early, and everything after it moves up
const rushEvents = [];
let shift = 0;
for (const x of b10.notes) { const cut = x.beats >= 2 ? 0.4 : 0; rushEvents.push({ midi: x.midi, start: x.at - shift, sound: x.beats - cut }); shift += cut; }
const rush = run(b10, rushEvents, { tolMs: 500 });
const rt = R.tips(rush.summary);
check("rush: half notes lasted 1.6", rush.summary.long.find((g) => g.beats === 2).lasted.toFixed(1) === "1.6", rush.summary.long);
check("rush: coached as moving on early", rt.some((t) => t.includes("are too short") && t.includes("1.6 beats instead of 2")), rt);
check("rush: long notes shrink next to short ones", rt.some((t) => t.includes("Long notes shrink")), rt);
check("rush: the early repeat after a long note is still its own note", rush.notes.every((x) => !x.missed), rush.notes.map((x) => [x.item.label, x.beats, x.missed]));

// A bow change in the middle of a half note doesn't split it into two notes
const split = run(b10, exact(b10).flatMap((e) => (e.sound === 2 ? [{ ...e, sound: 1 }, { ...e, start: e.start + 1, sound: 1 }] : [e])));
check("mid-note bow change merged", split.notes.every((x) => x.ok), split.notes.map((x) => [x.beats, x.missed, x.heldBeats && x.heldBeats.toFixed(2)]));

// Two repeated D5s slurred together with no stop: one of them isn't heard
const slurEv = exact(b16);
const k = b16.notes.findIndex((x, i) => i > 0 && x.midi === b16.notes[i - 1].midi && x.beats === 0.5 && b16.notes[i - 1].beats === 1);
slurEv[k - 1].sound += slurEv[k].sound; slurEv.splice(k, 1);
const slur = run(b16, slurEv);
check("merged repeat: exactly one note missed", slur.notes.filter((x) => x.missed).length === 1 && slur.notes.filter((x) => !x.ok).length <= 2, slur.notes.map((x) => [x.item.label, x.beats, x.missed]));

// A short stop between repeated notes (hooked bowing): the sound cuts off, ~40 ms where no pitch is heard at all
const stopEv = exact(b16, (x) => ({ sound: x.beats - 0.04, abrupt: true }));
const stop = run(b16, stopEv);
check("40 ms stops between repeats are heard as new notes", stop.notes.every((x) => !x.missed), stop.notes.map((x) => [x.item.label, x.beats, x.missed]));

// A wrong note on time is a wrong note, not a missed one, and doesn't throw the rest off
const wrongEv = exact(b10, (x, i) => (i === 4 ? { midi: x.midi - 1 } : {}));
const wrong = run(b10, wrongEv);
check("wrong note matched as wrong", wrong.notes[4].wrong === b10.notes[4].midi - 1 && !wrong.notes[4].missed && wrong.notes.filter((x) => !x.ok).length === 1, wrong.notes.map((x) => [x.item.label, x.wrong, x.missed]));

// Latency: detection 80 ms behind the click is taken off
const late = R.score(b16.notes, P.segment(perform(exact(b16), b16.rhythm.total).map((f) => ({ ...f, t: f.t + 80 })), { minNoteMs: 70 }), { t0: T0, beatMs: BEAT, lat: 80, tol: 15, tolMs: 90, total: b16.rhythm.total });
check("latency removed", late.notes.every((x) => x.ok) && Math.abs(late.summary.meanOnsetMs) < 30, late.summary.meanOnsetMs);

// The chart draws a row per 4 bars and a played bar per heard note
const ch = R.lanes(exs[7].notes, { total: 48, bar: 4, clicks: 2, label: (e) => e.label + e.oct });
check("lanes: 3 rows for 12 bars", /viewBox="0 0 660 156"/.test(ch.svg), ch.svg.slice(0, 80));
const ch2 = R.lanes(b16.notes, { total: 12, bar: 4, clicks: 1, results: clean.notes, label: (e) => e.label + e.oct });
check("lanes: played bars drawn", (ch2.svg.match(/opacity=".85"/g) || []).length === b16.notes.length);
check("head position", ch.head(20).x > 8 && ch.head(20).y1 === 52, ch.head(20));
check("report rounds", JSON.stringify(R.report(clean.summary, 2)).length < 800 && R.report(clean.summary, 2).dotted.ratio > 2.8, R.report(clean.summary, 2));
check("value names", R.valueName(1.5) === "dotted quarter" && R.fmtBeats(1.5) === "1½" && R.fmtBeats(0.5) === "½" && R.fmtBeats(2) === "2", [R.fmtBeats(1.5), R.fmtBeats(0.5)]);

// One long note cut short among others that lasted: named, not averaged away
{
  const long = (held) => ({ long: [{ beats: 2, n: 2, held, lasted: null, cutShort: 1 }], values: [], dotted: null, evenRuns: [], meanOnsetMs: 0 });
  const t = R.tips(long(1.75), { holdFrac: 0.85 });
  check("one of two half notes cut short", t.length === 1 && /1 of 2 half notes \(2 beats\) was cut short/.test(t[0]), t);
}

// ---------- The player's own beat ----------
{
  const at = (f) => exact(b16, (x) => { const s = f(x.at), e = f(x.at + x.beats); return { start: s, sound: e - s }; }); // every start moved by f
  const TOL = 90, sum = (r) => r.summary, wrongs = (r) => r.notes.filter((x) => !x.ok).map((x) => x.k), say = (r) => R.tips(r.summary, { bpm: 60, bar: 4, tolMs: TOL });
  check("with the click: no beat of its own, and it says so", sum(clean).pulse === null && sum(clean).onClick === clean.notes.length && say(clean)[0].startsWith("✓ With the click"), say(clean));

  const fast = run(b16, at((b) => b / 1.04));
  check("4% fast and even: every note counts", wrongs(fast).length === 0 && fast.summary.pulse && fast.summary.pulse.pct === 4 && Math.round(fast.summary.pulse.bpm) === 62, { w: wrongs(fast), p: fast.summary.pulse });
  check("4% fast: how few were on the click is kept", fast.summary.onClick < fast.notes.length / 2 && fast.notes.at(-1).clickMs < -300 && Math.abs(fast.notes.at(-1).timing) < 40, fast.notes.at(-1));
  check("4% fast: said in words", /^<b>Even, but 4% fast\.<\/b> \d+ of \d+ notes kept one steady beat, at ♩=62 instead of 60\. By the end you were 0\.\d beats ahead/.test(say(fast)[0]) && !say(fast).some((t) => /rushing|too short|shrink|rush:/.test(t)), say(fast));
  check("4% fast: lengths are in the player's beat", fast.summary.values.every((v) => Math.abs(v.lasted / v.beats - 1) < 0.05), fast.summary.values);
  const slow = run(b16, at((b) => b * 1.05));
  check("5% slow and even", wrongs(slow).length === 0 && slow.summary.pulse.pct === -5 && say(slow)[0].includes("Even, but 5% slow") && say(slow)[0].includes("behind the click"), say(slow));
  const latest = run(b16, at((b) => b + 0.2));
  check("the whole run 200 ms late: even, but not with the click", wrongs(latest).length === 0 && latest.summary.pulse.pct === 0 && say(latest)[0].startsWith("<b>Even, but not with the click."), say(latest));

  // One long note left early, then even: one note is off, not every one after it
  const cutAt = b16.notes.findIndex((x, i) => i > 2 && x.beats === 0.5), spot = b16.notes[cutAt].at;
  const early = run(b16, at((b) => (b >= spot - 1e-6 ? b - 0.35 : b)));
  check("one long note left early, then even: that note and the early one, nothing after", wrongs(early).join() === `${cutAt - 1},${cutAt}` && !early.notes[cutAt - 1].held && early.notes[cutAt - 1].onTime && early.summary.pulse.jumps.length === 1 && Math.abs(early.summary.pulse.jumps[0].ms + 350) < 40, { w: wrongs(early), p: early.summary.pulse, cutAt });
  check("and it's named, with its place in the bar", say(early).some((t) => t.includes("ms early</b>, and you carried on evenly") && /\(bar \d, “\d( &)?”\)/.test(t)), say(early));

  // 14 notes, the last 2 of them 200 ms ahead: 86% are with the click, although a beat that jumps would fit 13
  const line = Array.from({ length: 14 }, (_, i) => ({ midi: 60 + (i % 5), at: i, beats: 1, label: "x" })), det = line.map((e, i) => ({ t: 5000 + i * 1000 - (i > 11 ? 200 : 0), dur: 900, midi: e.midi, cents: 0 }));
  const most2 = R.score(line, det, { t0: 5000, beatMs: 1000, tolMs: 100, tol: 15 });
  check("12 of 14 on the click: the click it is", most2.summary.onClick === 12 && most2.summary.pulse === null && most2.notes.filter((x) => !x.ok).length === 2, most2.summary);

  // The rules behind it, on bare start times: 24 8ths at ♩=30
  const pts = (f) => Array.from({ length: 24 }, (_, i) => ({ at: i / 2, ms: f(i) })), O = { beatMs: 2000, tolMs: 120 };
  check("no own beat for a run that's with the click", R.ownPulse(pts((i) => (i % 2 ? 60 : -50)), O) === null);
  check("one or two wild notes aren't a new beat", R.ownPulse(pts((i) => (i === 7 ? 600 : i === 15 ? -500 : 0)), O) === null);
  check("too few notes to tell", R.ownPulse(pts((i) => -40 * i).slice(0, 5), O) === null);
  check("20% fast isn't the same rhythm any more", (R.ownPulse(pts((i) => -200 * i), O) || { fit: 0 }).fit < 0.85 * 24);
  let even = 0, most = 0;
  for (let t = 0; t < 200; t++) { const p = R.ownPulse(pts(() => (rand() - 0.5) * 800), O); if (p) most = Math.max(most, p.fit); if (p && p.fit >= 0.85 * 24) even++; }
  check("notes scattered ±400 ms never pass for even", even === 0, { even, most });
  const swing = R.ownPulse(pts((i) => (i % 2 ? 330 : 0)), O); // long–short 8ths: ⅔ + ⅓
  check("nor do swung 8ths", !swing || swing.fit < 0.85 * 24, swing);
  const t0 = Date.now(); R.ownPulse(Array.from({ length: 200 }, (_, i) => ({ at: i / 2, ms: -30 * i })), O);
  check("200 notes in under a second", Date.now() - t0 < 1000, Date.now() - t0);
}

// ---------- How many clicks, and the ladder ----------
{
  const N = b16.notes, T3 = [{ at: 0, beats: 1 / 3 }, { at: 1 / 3, beats: 1 / 3 }, { at: 2 / 3, beats: 1 / 3 }];
  check("16ths up to ♩=60, then 8ths", R.finest(N, 30) === 4 && R.finest(N, 60) === 4 && R.finest(N, 61) === 2 && R.finest(N, 120) === 2);
  check("no 16ths across triplets", R.finest(T3, 40) === 2);
  check("a beat that's an 8th: 16ths up to ♪=120, then 8ths", R.finest(N, 60, 8) === 2 && R.finest(N, 120, 8) === 2 && R.finest(N, 121, 8) === 1);
  check("clicks and lengths by their written names", [R.clickName(2), R.clickName(2, 8), R.clickName(1, 8), R.clickName(4, 8), R.valueName(1), R.valueName(1, 8), R.valueName(1.5, 8), R.valueName(3, 8), R.valueName(6, 8)].join() === "8ths,16ths,8ths,,quarter,8th,dotted 8th,dotted quarter,dotted half");
  // runs: [passed, share on the click, own tempo] in a row, each at what the ladder says
  const go = (lad, runs, o = {}) => runs.reduce((l, [passed, share, ownBpm]) => R.ladder(l, { bpm: l.bpm, clicks: l.clicks, passed, share, ownBpm, tier: 1, notes: N, ...o }), lad);
  const at = (l) => `${l.clicks}@${l.bpm} ${l.move}`, from = (clicks, bpm) => ({ clicks, bpm, passes: 0, fails: 0 }); // as saved before there were 16ths
  const YES = [true, 1], OFFPITCH = [false, 0.95], EVEN = [true, 0.4, 31], LOST = [false, 0.4];
  check("3 with the click: every other click goes", at(go(from(4, 30), [YES, YES, YES])) === "2@30 fewer" && at(go(from(2, 30), [YES, YES, YES])) === "1@30 fewer");
  check("even when the pitch wasn't clean", at(go(from(4, 30), [OFFPITCH, OFFPITCH, OFFPITCH])) === "2@30 fewer", go(from(4, 30), [OFFPITCH, OFFPITCH, OFFPITCH]));
  check("2 off the click: more clicks", at(go(from(1, 30), [LOST, LOST])) === "2@30 more" && at(go(from(2, 30), [EVEN, EVEN])) === "4@30 more");
  check("3 passes on beats: faster", at(go(from(1, 50), [YES, YES, YES])) === "1@53 faster");
  check("even but off the click still gets faster, once there are no more clicks to add", at(go(from(4, 30), [EVEN, EVEN, EVEN])) === "4@32 faster");
  check("not when it was even but slower than the click", go(from(4, 40), [[true, 0.4, 37], [true, 0.4, 37], [true, 0.4, 37]]).bpm === 40);
  check("its best is the tempo it was really played at", go(from(4, 40), [[true, 0.4, 37]]).best === 37 && go(from(4, 40), [[true, 0.4, 43]]).best === 40);
  check("2 misses with nothing to add: slower", at(go(from(4, 50), [LOST, LOST])) === "4@46 slower" && at(go(from(2, 90), [LOST, LOST])) === "2@83 slower");
  check("30 is the floor, and it says so", at(go(from(4, 30), [LOST, LOST])) === "4@30 floor");
  check("past ♩=60 the 16ths go", at(go(from(4, 60), [[true, 0.4, 62], [true, 0.4, 62], [true, 0.4, 62]])) === "2@64 faster");
  check("a run at another tempo starts the count again", go({ ...from(4, 30), stay: 2 }, [YES], { bpm: 34 }).stay === 1);
  check("🥇 for the goal tempo needs the click, on beats only", go(from(1, 60), [YES], { tier: 3 }).gold === 60 && go(from(1, 60), [EVEN], { tier: 3 }).gold === undefined && go(from(2, 60), [YES], { tier: 3 }).gold === undefined);
  const e = R.lanes(N, { total: 12, bar: 4, clicks: 4, label: (x) => x.label }).svg;
  check("the count under the notes: 1 e & a", (e.match(/>e<\/text>/g) || []).length === 12 && (e.match(/>a<\/text>/g) || []).length === 12 && (e.match(/>&amp;<\/text>/g) || []).length === 12);
  const rep = R.report(run(b16, exact(b16, (x) => ({ start: x.at / 1.04, sound: x.beats / 1.04 }))).summary, 4);
  check("report: the beat they kept", rep.clicksPerBeat === 4 && rep.ownBeat.pctFaster === 4 && rep.ownBeat.notesOnIt === b16.notes.length && rep.notesOnClick < 8, rep);
}

// ---------- 6/8, slurred: scored like any other rhythm, named by the notes on the page ----------
{
  const beatMs = 1000, long = { ...six, notes: [0, 12].flatMap((o) => six.notes.map((x) => ({ ...x, at: x.at + o }))) };
  const play = (stretch) => long.notes.map((x) => ({ t: 500 + x.at * beatMs * stretch, dur: x.beats * beatMs * stretch, midi: x.midi, cents: 0 }));
  const o = { t0: 500, beatMs, total: 24, unit: 8 }, on = R.score(long.notes, play(1), o), fast = R.score(long.notes, play(0.95), o);
  check("no gaps between the notes of a bow: all of them count", on.notes.every((x) => x.ok), on.notes.map((x) => x.ok));
  check("the tips say 8ths and ♪", R.tips(fast.summary, { bpm: 60, bar: 6, unit: 8 }).join(" ").includes("♪=63 instead of 60"), R.tips(fast.summary, { bpm: 60, bar: 6, unit: 8 }));
  check("long notes by their written name", R.tips(on.summary, { bpm: 60, bar: 6, unit: 8 }).join(" ").includes("Quarter notes (2 beats) held"), R.tips(on.summary, { bpm: 60, bar: 6, unit: 8 }));
  const eighths = [0, 1, 2, 3, 4, 5].map((k) => ({ midi: 69 + (k % 2) * 2, label: "A", oct: 4, at: k, beats: 1 })), hurry = eighths.map((x, k) => ({ t: 500 + k * 850, dur: 850, midi: x.midi, cents: 0 }));
  check("a run of 8ths is a run of short notes in 6/8 too", R.score(eighths, hurry, { ...o, total: 6 }).summary.evenRuns.length === 1 && R.score(eighths, hurry, { ...o, total: 6, unit: 4 }).summary.evenRuns.length === 0);
}

console.log(fails ? `${fails} failed` : "all pass");
process.exit(fails ? 1 : 0);
