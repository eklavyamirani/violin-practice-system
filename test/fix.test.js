// Run: node test/fix.test.js — checks the Watch line rule and Fix mode (fix.js) with synthetic steady pitches.
const F = require("../fix.js");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };

// ---------- The Watch line ----------
const it = (key, midi, extra = {}) => ({ key, midi, string: "D", finger: "2", pos: 1, ...extra });
const E4 = it("E4D", 64, { finger: "1" }), Fs4 = it("F#4D", 66), G4 = it("G4D", 67, { finger: "3" }), D4 = it("D4D", 62, { finger: "0", pos: null });
const seq = [D4, E4, Fs4, G4, Fs4, E4, D4];
const watch = (recent, more = {}) => F.watchOut(seq, { "F#4D": { recent }, ...more });

check("6¢ average, all one side: shows", watch([6, 6, 6, 6, 6, 6, 6, 6]) && watch([6, 6, 6, 6, 6, 6, 6, 6]).it === Fs4);
check("just under 6¢: nothing", watch([6, 6, 6, 6, 6, 6, 6, 5]) === null);
check("flat side too", watch([-8, -8, -8, -8, -8, -8, -8, -8]).avg === -8);
check("fewer than 8 landings: nothing", watch([20, 20, 20, 20, 20, 20, 20]) === null);
// 70% on the sharp side is enough, 60% isn't (the average is well over 6¢ in both)
check("70% one-sided: shows", watch([20, 20, 20, 20, 20, 20, 20, -5, -5, -5]) !== null);
check("60% one-sided (mixed): nothing", watch([30, 30, 30, 30, 30, 30, -5, -5, -5, -5]) === null);
check("zeros don't count as either side", watch([20, 20, 20, 20, 20, 0, 0, 0]) === null);
check("open strings are never flagged", F.watchOut(seq, { D4D: { recent: Array(10).fill(30) } }) === null);
check("no history: nothing", F.watchOut(seq, {}) === null);
const both = F.watchOut(seq, { "F#4D": { recent: Array(8).fill(10) }, G4D: { recent: Array(8).fill(-14) } });
check("the worse note wins", both.it === G4 && both.n === 8 && both.side === 1, both);

// The approach for Fix this progression: across a shift or a string crossing first
check("approach: the note before it", F.approach(seq, Fs4) === E4);
const A4 = it("A4A", 69, { string: "A", finger: "1", pos: 1 }), B4 = it("B4A", 71, { string: "A", finger: "2", pos: 1 });
const C5 = it("C5A3", 72, { string: "A", finger: "1", pos: 3 }), D5 = it("D5A3", 74, { string: "A", finger: "2", pos: 3 });
check("approach: a string crossing beats a same-string step", F.approach([G4, A4, B4, A4], A4) === G4);
check("approach: a shift beats a crossing", F.approach([G4, A4, B4, C5, D5, C5], C5) === B4 && F.approach([E4, A4, B4, D5, C5], C5) === D5);
check("approach: none when the note starts the drill", F.approach([Fs4, G4], Fs4) === null);

// ---------- Fix mode ----------
// Feeds a fix a performance: { midi, c, ms } notes and { rest } gaps, in 20 ms frames. The pitch counts as steady
// after 220 ms, as in the app. Returns every event.
function play(f, parts, t0 = 0) {
  let t = t0;
  const ev = [];
  for (const p of parts) {
    const ms = p.rest !== undefined ? p.rest : p.ms || 600;
    for (let e = 0; e < ms; e += 20, t += 20) {
      const sounding = p.rest === undefined, stable = sounding && e >= 220 ? p.midi + (p.c || 0) / 100 : null;
      const r = F.step(f, t, stable, sounding);
      if (r && r.type !== "tick") ev.push({ ...r, t });
    }
  }
  return { ev, t };
}
const note = (midi, c = 0, ms = 600) => ({ midi, c, ms });
const rest = (ms = 400) => ({ rest: ms });
const reps = (midi, cents) => cents.flatMap((c) => [note(midi, c), rest()]);
const repsOf = (r) => r.ev.filter((e) => e.type === "rep");

// Silver tolerance (±15¢): a miss empties the set, three clean fill it, then a break
let f = F.start({ kind: "note", target: Fs4, tol: 15, avg: 12 });
let r = play(f, reps(66, [20, 3, -2]));
check("±20¢ at Silver is a miss", repsOf(r)[0].ok === false && Math.round(repsOf(r)[0].cents) === 20, repsOf(r)[0]);
check("two clean after a miss: not a set yet", f.sets === 0 && f.count === 2 && f.phase === "play");
r = play(f, [note(66, 30), rest(), ...reps(66, [1, 2, 3])], r.t);
check("a miss empties the set", repsOf(r)[0].ok === false && f.sets === 1);
check("three clean in a row: set 1, then a 10-second break", f.phase === "break" && f.breakWhy === "set" && f.breakUntil === repsOf(r)[3].t + F.BREAK_MS, f.phase);

// Nothing is scored during the break, even a perfect note
const before = f.reps.length;
r = play(f, [note(66, 0, 3000), rest(2000), note(66, 0, 3000)], r.t);
check("nothing scored during the break", f.reps.length === before && f.phase === "break");
r = play(f, [rest(2000)], r.t);
check("after the break: listening again", f.phase === "play" && r.ev.some((e) => e.type === "breakEnd") && r.ev.some((e) => e.type === "listen"), r.ev);
r = play(f, reps(66, [4, -4, 15]), r.t);
check("set 2: done", f.phase === "done" && F.done(f) && F.clean(f) === 8 && F.misses(f) === 2, { phase: f.phase, reps: f.reps });
check("nothing more once done", play(f, reps(66, [0]), r.t).ev.length === 0 && f.reps.length === 10);

// The quiet gap: one long note counts once; a note with no gap after it doesn't count twice
f = F.start({ kind: "note", target: Fs4, tol: 25 });
r = play(f, [note(66, 0, 4000)]);
check("one long note counts once", repsOf(r).length === 1);
r = play(f, [rest(200), note(66, 0, 600)], r.t);
check("a gap shorter than 0.3 s isn't a new repetition", repsOf(r).length === 0 && f.reps.length === 1);
r = play(f, [rest(320), note(66, 0, 600)], r.t);
check("after 0.3 s of quiet it listens again", repsOf(r).length === 1 && f.reps.length === 2);

// Tolerance per medal level
for (const [tol, inside, outside] of [[25, 25, 26], [15, 15, 16], [10, 10, 11]]) {
  f = F.start({ kind: "note", target: Fs4, tol });
  r = play(f, reps(66, [inside, -inside, outside, -outside]));
  check(`±${tol}¢: ${inside} clean, ${outside} a miss`, repsOf(r).map((e) => e.ok).join() === "true,true,false,false", repsOf(r).map((e) => e.cents));
}

// Three misses in a row: a break too, and the set starts empty after it
f = F.start({ kind: "note", target: Fs4, tol: 15 });
r = play(f, [...reps(66, [2]), ...reps(66, [30, 28, 33])]);
check("three misses in a row: a 10-second break", f.phase === "break" && f.breakWhy === "misses" && f.count === 0 && f.sets === 0, f);
r = play(f, [rest(10500)], r.t);
r = play(f, reps(66, [1, 1]), r.t);
check("two misses, a clean one, two misses: no break", (() => {
  const g = F.start({ kind: "note", target: Fs4, tol: 15 });
  play(g, reps(66, [30, 30, 0, 30, 30]));
  return g.phase !== "break" && g.missRun === 2;
})());

// How many clean in a row fill a set is the player's setting: 3 unless they change it, from 1 to 10
check("the default is 3 clean in a row", F.SET === 3 && F.start({ kind: "note", target: Fs4, tol: 15 }).set === 3);
check("setting: whole numbers from 1 to 10, anything else is 3",
  [[1, 1], [2, 2], [10, 10], [0, 1], [-4, 1], [11, 10], [99, 10], [2.6, 3], ["5", 5], [null, 3], [undefined, 3], ["", 3], ["x", 3], [NaN, 3]].every(([v, want]) => F.setSize(v) === want),
  [0, 11, 2.6, "5", null, "x"].map(F.setSize));
f = F.start({ kind: "note", target: Fs4, tol: 15, set: 2 });
r = play(f, reps(66, [1, 2]));
check("set to 2: two clean in a row fill set 1, then the break", f.set === 2 && f.sets === 1 && f.phase === "break" && f.breakWhy === "set" && f.reps.length === 2, f);
r = play(f, [rest(10500), ...reps(66, [0, 30, 1, 2])], r.t);
check("set to 2: a miss still empties the set; two more clean and it is done", f.phase === "done" && F.clean(f) === 5 && F.misses(f) === 1, { phase: f.phase, reps: f.reps });
f = F.start({ kind: "note", target: Fs4, tol: 15, set: 5 });
r = play(f, reps(66, [1, 2, 3, 4]));
check("set to 5: four clean are not a set", f.sets === 0 && f.count === 4 && f.phase === "play");
r = play(f, reps(66, [20, 1, 1, 1, 1, 1]), r.t);
check("set to 5: a miss empties it, five in a row fill it", f.sets === 1 && f.phase === "break" && F.clean(f) === 9, f.reps);
f = F.start({ kind: "note", target: Fs4, tol: 15, set: 1 });
r = play(f, [...reps(66, [1]), rest(10500), ...reps(66, [1])]);
check("set to 1: one clean, the break, one more: done", f.phase === "done" && f.reps.length === 2, f);
f = F.start({ kind: "note", target: Fs4, tol: 15, set: 3 });
r = play(f, [...reps(66, [30, 28, 33])]);
check("three misses in a row still give a break whatever the setting", f.phase === "break" && f.breakWhy === "misses" && F.MISS_BREAK === 3);
// Changed during a fix: what was played is kept, but only a repetition fills a set
f = F.start({ kind: "note", target: Fs4, tol: 15 });
r = play(f, reps(66, [1, 2]));
check("changed from 3 to 5 with two clean: the two are kept", F.resize(f, 5) === 5 && f.set === 5 && f.count === 2 && f.sets === 0 && f.phase === "play");
check("changed down to 2 with two clean: one more is still needed", F.resize(f, 2) === 2 && f.count === 1 && f.sets === 0 && f.phase === "play", f);
r = play(f, reps(66, [1]), r.t);
check("...and that one fills the set", f.sets === 1 && f.phase === "break", f);
check("changed during the break: the break goes on, finished sets stay", F.resize(f, 4) === 4 && f.phase === "break" && f.sets === 1 && f.count === 0);
r = play(f, [rest(10500), ...reps(66, [0, 0, 0])], r.t);
check("set 2 then needs the new number", f.phase === "play" && f.count === 3 && !F.done(f));
r = play(f, reps(66, [0]), r.t);
check("...and is done on it", f.phase === "done" && F.done(f));
check("out of range while changing is held at the ends", F.resize(F.start({ kind: "note", target: Fs4, tol: 15 }), 0) === 1 && F.resize(F.start({ kind: "note", target: Fs4, tol: 15 }), 42) === 10);

// Wrong notes
f = F.start({ kind: "note", target: Fs4, tol: 25 });
r = play(f, [note(65, 0, 400), note(66, 0, 600), rest()]);
check("a wrong note on the way, then the target in tune: a miss", repsOf(r).length === 1 && !repsOf(r)[0].ok && repsOf(r)[0].wrong === 65 && f.reps[0].c === 0, f.reps);
r = play(f, [note(67, 0, 500), rest(500)], r.t);
check("a wrong note and then stopping: a miss with no cents", repsOf(r).length === 1 && f.reps[1].c === null && f.reps[1].wrong === 67, f.reps);
r = play(f, reps(66, [0]), r.t);
check("the next repetition starts clean", repsOf(r)[0].ok === true);

// Fix this progression: the approach note only has to be the right note; then the target
f = F.start({ kind: "progression", target: Fs4, from: E4, tol: 15 });
check("progression has two steps", f.kind === "progression" && f.steps[0] === E4 && f.steps[1] === Fs4);
r = play(f, [note(64, 40), note(66, 5), rest()]);
check("approach 40¢ off is fine; target +5: clean", r.ev[0].type === "approach" && repsOf(r)[0].ok, r.ev);
r = play(f, [note(64, 0), note(66, 22), rest()], r.t);
check("progression: target outside tolerance is a miss", repsOf(r)[0].ok === false);
r = play(f, [note(64, 0), note(65, 0, 400), note(66, 0), rest()], r.t);
check("progression: a wrong note between them is a miss", repsOf(r)[0].ok === false && repsOf(r)[0].wrong === 65, r.ev);
r = play(f, [note(69, 0, 400), rest(100), note(64, 0), note(66, 0), rest()], r.t);
check("progression: anything before the approach note is ignored", repsOf(r).length === 1 && repsOf(r)[0].ok, r.ev);
r = play(f, [note(66, 0), rest()], r.t);
check("progression: the target without the approach doesn't count", repsOf(r).length === 0);
check("no approach note given: a plain note fix", F.start({ kind: "progression", target: Fs4, from: null, tol: 15 }).kind === "note");

// ---------- What the screen shows (the card, and what the tuner reads against) ----------
// A note that was accepted stays for as long as it still sounds; nothing here changes what is scored.
const shows = (g, pitch) => { const s = F.showing(g, pitch); return s && [s.it, s.held]; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
f = F.start({ kind: "progression", target: Fs4, from: E4, tol: 15 });
check("screen: before anything is played, the first note", same(shows(f, null), [E4, false]) && same(shows(f, 64.03), [E4, false]));
r = play(f, [note(64, 3, 400)]);
check("screen: the first note is accepted after 0.22 s...", f.step === 1 && r.ev[0].type === "approach");
check("screen: ...and stays while it still sounds", same(shows(f, 64.03), [E4, true]));
check("screen: the target once the player leaves the first note, or stops", same(shows(f, 66.02), [Fs4, false]) && same(shows(f, null), [Fs4, false]) && same(shows(f, 65.1), [Fs4, false]));
r = play(f, [note(66, 2, 400)], r.t);
check("screen: the target is judged while it is still held...", f.phase === "quiet" && repsOf(r)[0].ok);
check("screen: ...and stays until the bow stops", same(shows(f, 66.02), [Fs4, true]) && same(shows(f, 66.4), [Fs4, true]));
check("screen: the first note again once the target has stopped", same(shows(f, null), [E4, false]) && same(shows(f, 64), [E4, false]));
// Playing on before the bow has stopped is not listened to: the screen is told, so it can say so
const early = (g, pitch) => F.showing(g, pitch).early;
check("screen: the held target and silence are not 'playing on'", early(f, 66.02) === false && early(f, null) === false);
check("screen: another note before the quiet is 'playing on'", early(f, 64) === true && early(f, 69) === true);
r = play(f, [note(66, 2, 3000)], r.t);
check("screen: holding the target on changes nothing in the count", f.reps.length === 1 && f.count === 1 && f.phase === "quiet");
r = play(f, [note(64, 0, 600), note(66, 0, 600), note(64, 0, 600), note(66, 0, 600)], r.t);
check("screen: nor does playing on without a stop (those tries are not listened to)", f.reps.length === 1 && f.phase === "quiet");
r = play(f, [rest(400)], r.t);
check("screen: once listening again, nothing is 'playing on'", f.phase === "play" && early(f, 64) === false && early(f, 69) === false && early(f, null) === false);
r = play(f, [note(64, 0, 400)], r.t);
check("screen: nor while the first note is held", f.step === 1 && early(f, 64) === false && early(f, 66) === false);
// A semitone apart, the two notes' ±60¢ ranges overlap: the nearer note is the one being played
f = F.start({ kind: "progression", target: G4, from: Fs4, tol: 15 });
play(f, [note(66, 5, 400)]);
check("screen, a semitone apart: a first note a little toward the target is still the first note", f.step === 1 && same(shows(f, 66.05), [Fs4, true]) && same(shows(f, 66.45), [Fs4, true]));
check("screen, a semitone apart: nearer the target is the target", same(shows(f, 66.55), [G4, false]) && same(shows(f, 67.02), [G4, false]));
play(f, [note(67, 2, 400)], 400);
check("screen, a semitone apart: the held target is the target, not the first note 100¢ sharp", f.phase === "quiet" && same(shows(f, 67.02), [G4, true]) && same(shows(f, 66.58), [G4, true]) && same(shows(f, 66.45), [Fs4, false]));
// Fix this note has one note: it is always the one on the screen
f = F.start({ kind: "note", target: Fs4, tol: 15 });
check("screen, one note: the target while playing", same(shows(f, null), [Fs4, false]) && same(shows(f, 66), [Fs4, false]));
play(f, [note(66, 2, 400)]);
check("screen, one note: still the target after it is judged, held or not", f.phase === "quiet" && same(shows(f, 66.02), [Fs4, true]) && same(shows(f, null), [Fs4, false]));
play(f, [rest(400), ...reps(66, [1, 1])], 400);
// In a break and when done the screen is still on a note of the fix (#52): the card's name and its fingering are
// one note's, whatever is heard
check("screen, one note, in a break: the target, held or not, whatever is heard", f.phase === "break" && same(shows(f, 66), [Fs4, true]) && same(shows(f, null), [Fs4, false]) && same(shows(f, 69), [Fs4, false]));
f = F.start({ kind: "progression", target: Fs4, from: E4, tol: 15 });
r = play(f, [...[1, 2].flatMap((c) => [note(64, 0), note(66, c), rest()]), note(64, 0), note(66, 1, 400)]);
check("screen, in a break: the target while it still sounds", f.phase === "break" && same(shows(f, 66.02), [Fs4, true]) && same(shows(f, 66.4), [Fs4, true]));
check("screen, in a break: then the first note of the next try, whatever is heard", same(shows(f, null), [E4, false]) && same(shows(f, 64), [E4, false]) && same(shows(f, 69), [E4, false]));
check("screen, in a break: playing is never 'playing on' (the panel already says to rest)", early(f, 64) === false && early(f, 69) === false && early(f, null) === false);
r = play(f, [note(66, 0, 3000), rest(8000)], r.t);
check("screen, in a break: nothing played in it is counted", f.reps.length === 3 && f.sets === 1 && f.phase === "play");
r = play(f, [...[1, 2].flatMap((c) => [note(64, 0), note(66, c), rest()]), note(64, 0), note(66, 1, 400)], r.t);
check("screen, when done: the target, held or not, whatever is heard", f.phase === "done" && same(shows(f, 66.02), [Fs4, true]) && same(shows(f, null), [Fs4, false]) && same(shows(f, 64), [Fs4, false]) && same(shows(f, 69), [Fs4, false]) && early(f, 64) === false);
f = F.start({ kind: "progression", target: G4, from: Fs4, tol: 15 });
play(f, [...[1, 2].flatMap((c) => [note(66, 0), note(67, c), rest()]), note(66, 0), note(67, 1, 400)]);
check("screen, a semitone apart, in a break: the held target is the target, the first note once it is nearer", f.phase === "break" && same(shows(f, 67.02), [G4, true]) && same(shows(f, 66.58), [G4, true]) && same(shows(f, 66.45), [Fs4, false]));

// ---------- The fix log ----------
const NOW = new Date(2026, 10, 21, 18, 0).getTime(), DAY = 86400000;
const name = (m) => ({ 64: "E4", 65: "F4", 66: "F#4", 67: "G4" })[m];
f = F.start({ kind: "progression", target: Fs4, from: E4, tol: 15, avg: 11.6 });
play(f, [note(64, 0), note(65, 0, 400), note(66, 0), rest(), ...[3, 1, 2, 0, 0, 0].flatMap((c) => [note(64, 0), note(66, c), rest()])]);
let rec = F.record(f, NOW, name);
check("record: every repetition's cents, the wrong note named", JSON.stringify(rec.reps.map((x) => x.c)) === "[0,3,1,2]" && rec.reps[0].wrong === "F4" && rec.reps[0].ok === false, rec.reps);
check("record: what, where and how it went", rec.t === NOW && rec.key === "F#4D" && rec.note === "F#4" && rec.from === "E4" && rec.kind === "progression" && rec.tol === 15 && rec.watchAvg === 12 && rec.clean === 3 && rec.misses === 1 && rec.done === false, rec);
check("record: the set size it was played with", rec.set === 3 && F.record((() => { const g = F.start({ kind: "note", target: Fs4, tol: 15, set: 4 }); play(g, reps(66, [0])); return g; })(), NOW, name).set === 4, rec.set);
check("record: nothing played, nothing logged", F.record(F.start({ kind: "note", target: Fs4, tol: 15 }), NOW) === null);

const done = { t: NOW - 3600000, key: "F#4D", done: true }, stopped = { t: NOW - 1800000, key: "F#4D", done: false };
let log = F.add([], done, NOW);
log = F.add(log, stopped, NOW);
log = F.add(log, { t: NOW - DAY, key: "F#4D", done: true }, NOW);
log = F.add(log, { t: NOW - 600000, key: "G4D", done: true }, NOW);
check("fixed today counts finished fixes of that note today", F.doneToday(log, "F#4D", NOW) === 1 && F.doneToday(log, "G4D", NOW) === 1 && F.doneToday(log, "E4D", NOW) === 0);
check("log newest first, no duplicates", log[0].key === "G4D" && F.add(log, done, NOW).length === 4);
check("log drops fixes older than 90 days", F.add(log, { t: NOW - 91 * DAY, key: "x", done: true }, NOW).length === 4);
let big = [];
for (let i = 0; i < 230; i++) big = F.add(big, { t: NOW - i * 60000, key: "x", done: true }, NOW);
check("log keeps at most 200", big.length === F.KEEP && big[0].t === NOW);

// ---------- Judged from the touchdown (landing.js), as the app does ----------
// Frames at 10 ms: a note touches down at c cents and, with `to`, slides there over 150 ms after 80 ms.
const Landing = require("../landing.js");
function playJudged(f, parts, t0 = 0) {
  let t = t0;
  const ev = [], frames = [];
  const judge = (target, prev, from) => { // index.html's fixJudge
    const fr = from === null ? frames : frames.filter((x) => x.t >= from);
    if (!fr.length) return null;
    const i = prev ? Landing.onsetIndex(fr, target.midi, fr[fr.length - 1].t, { prev: prev.midi }) : 0;
    return i < 0 ? null : Landing.placeTry(fr.slice(i), target.midi);
  };
  for (const p of parts) {
    const ms = p.rest !== undefined ? p.rest : p.ms || 600, settle = p.to !== undefined ? 230 : 0;
    for (let e = 0; e < ms; e += 10, t += 10) {
      const sounding = p.rest === undefined;
      const c = !sounding ? null : p.to === undefined || e < 80 ? p.c : e >= 230 ? p.to : p.c + (p.to - p.c) * (e - 80) / 150;
      frames.push({ t, m: sounding ? p.midi + c / 100 : null });
      const stable = sounding && e >= 220 + settle ? p.midi + c / 100 : null;
      const r = F.step(f, t, stable, sounding, judge);
      if (r && r.type !== "tick") ev.push({ ...r, t });
    }
  }
  return { ev, t };
}
f = F.start({ kind: "note", target: Fs4, tol: 15, avg: 12, t: 0 });
r = playJudged(f, [{ midi: 66, c: 22, to: 2, ms: 700 }, rest()]);
let rp = repsOf(r)[0];
check("judged: lands 22¢ off and slides in = a miss", rp && rp.ok === false && Math.round(rp.cents) === 22 && Math.round(rp.slide) === -20, rp);
check("judged: the slide is kept with the repetition", f.reps[0].s === -20 && F.record(f, 1).reps[0].s === -20, f.reps[0]);
r = playJudged(f, [{ midi: 66, c: 4, ms: 600 }, rest()], r.t);
rp = repsOf(r)[0];
check("judged: a clean placement is clean", rp && rp.ok === true && Math.round(rp.cents) === 4 && rp.slide === null, rp);
r = playJudged(f, [{ midi: 66, c: 20, ms: 600 }, rest()], r.t);
check("judged: placed 20¢ off and left there = a miss", repsOf(r)[0].ok === false && repsOf(r)[0].slide === null, repsOf(r)[0]);
r = playJudged(f, [{ midi: 66, c: 3, ms: 340 }, rest()], r.t);
check("judged: a short clean note is still judged after the bow stops", repsOf(r).length === 1 && repsOf(r)[0].ok, r.ev);
// Progression across a string crossing: judged from the target's own touchdown, after the approach note
const B4c = it("B4A", 71, { string: "A", finger: "2", pos: 1 });
f = F.start({ kind: "progression", target: B4c, from: it("E5E", 76, { string: "E", finger: "0", pos: null }), tol: 15, t: 0 });
r = playJudged(f, [{ midi: 76, c: 0, ms: 500 }, { midi: 71, c: -24, to: -1, ms: 700 }, rest(), { midi: 76, c: 0, ms: 500 }, { midi: 71, c: 2, ms: 600 }, rest()]);
check("judged progression: slid target is a miss, a clean one is clean", repsOf(r).length === 2 && !repsOf(r)[0].ok && repsOf(r)[0].slide !== null && repsOf(r)[1].ok, repsOf(r));
// Progression across a shift: a shift's own slide is expected, so the steady pitch is judged (landing.js)
f = F.start({ kind: "progression", target: C5, from: B4c, tol: 15, t: 0 });
r = playJudged(f, [{ midi: 71, c: 0, ms: 500 }, { midi: 72, c: -25, to: 3, ms: 700 }, rest()]);
check("judged progression across a shift: settles in tune = clean", repsOf(r).length === 1 && repsOf(r)[0].ok && Math.round(repsOf(r)[0].cents) === 3, repsOf(r));

// ---------- Fix my hand frame ----------
{
  // D string, 1st position, D major: E F♯ G A. A scale fingering made up here stands in for Scales.fingering
  const A4d = it("A4D", 69, { finger: "4" }), F4 = it("F4D", 65, { finger: "2" }), KEY = { 1: E4, 2: Fs4, 3: G4, 4: A4d }, nat = (f) => KEY[f];
  const names = (a) => a && a.map((x) => x.key).join(" ");
  check("frame: fingers 1-4 around the note, from the key", names(F.frameOf(G4, [G4, Fs4], nat)) === "E4D F#4D G4D A4D", F.frameOf(G4, [G4, Fs4], nat));
  check("frame: an accidental the drill uses replaces the key's note", names(F.frameOf(G4, [F4, G4, F4, Fs4], nat)) === "E4D F4D G4D A4D");
  check("frame: the note itself always stays in it", names(F.frameOf(F4, [Fs4, Fs4, F4], nat)) === "E4D F4D G4D A4D");
  check("frame: other strings and positions don't count", names(F.frameOf(G4, [it("C5A", 72, { string: "A", finger: "2" }), it("G4D3", 67, { finger: "2", pos: 3 })], nat)) === "E4D F#4D G4D A4D");
  check("frame: none for an open string or a stretched 4th finger", F.frameOf(D4, seq, nat) === null && F.frameOf(it("B4D", 71, { finger: "4x" }), seq, nat) === null);
  check("frame: none when two fingers share a pitch", F.frameOf(G4, [it("G4Dx", 67, { finger: "2" })], nat) === null);

  const FR = [E4, Fs4, G4, A4d], judge = (c, tol = 25) => F.judgeFrame(c, FR, tol);
  let j = judge([0, 2, 33, 10]);
  check("gaps: err is how much wider than it should be", j.gaps.map((g) => g.err).join() === "2,31,-23" && j.gaps.map((g) => g.step).join() === "2,1,2", j.gaps);
  check("gaps: the finger that's out is the one to move", !j.ok && j.worst.lo === 1 && j.worst.hi === 2 && j.move === 2, j);
  j = judge([-30, 0, 2, 1]);
  check("gaps: also when it's the lower finger", !j.ok && j.worst.lo === 0 && j.move === 0, j);
  j = judge([-30, -28, -32, -29]);
  check("gaps right, whole hand flat: not clean, and no finger to blame", !j.ok && j.worst === null && j.move === null && Math.round(j.hand) === -30, j);
  check("clean: 24¢ gaps at Bronze, not at Silver", judge([0, 24, 0, 24]).ok && !judge([0, 24, 0, 24], 15).ok);

  check("orders: every finger once, never the scale", F.ORDERS.every((o) => [...o].sort().join() === "1,2,3,4" && o.join() !== "1,2,3,4" && o.join() !== "4,3,2,1") && new Set(F.ORDERS.map(String)).size === F.ORDERS.length);
  const moves = new Set(F.ORDERS.flatMap((o) => o.slice(1).map((x, i) => `${o[i]}${x}`)));
  check("orders: together they cover every move from finger to finger", moves.size === 12, [...moves]);

  // off: ¢ per finger. One try in the fix's current order, then a stop
  const tryIt = (f, off, ms = 600) => [...f.steps.map((x) => note(x.midi, off[+x.finger - 1], ms)), rest()];
  const go = (o = {}) => F.startFrame({ frame: FR, target: G4, tol: 25, avg: 20, ...o });
  f = go();
  const first = f.steps.map((x) => x.finger).join("");
  r = play(f, tryIt(f, [0, 2, 33, 10]));
  check("a wide half step is one miss, told finger by finger", repsOf(r).length === 1 && !repsOf(r)[0].ok && r.ev.filter((e) => e.type === "note").length === 3 && JSON.stringify(f.reps[0]) === JSON.stringify({ c: 33, ok: false, f: [0, 2, 33, 10] }), f.reps);
  check("after a miss the same order again", f.steps.map((x) => x.finger).join("") === first && f.landed.length === 0);
  r = play(f, tryIt(f, [0, 2, 5, 3]), r.t);
  check("clean: counted, and a new order", f.count === 1 && f.reps[1].ok && f.steps.map((x) => x.finger).join("") !== first);
  for (let k = 0; k < 2; k++) r = play(f, tryIt(f, [0, 2, 5, 3]), r.t);
  check("three clean: a set, then the break", f.sets === 1 && f.phase === "break");
  r = play(f, [rest(F.BREAK_MS + 500)], r.t);
  for (let k = 0; k < 3; k++) r = play(f, tryIt(f, [0, 2, 8, 3]), r.t);
  check("two sets: done", f.phase === "done" && F.clean(f) === 6 && F.misses(f) === 1);
  check("the gap that was worst at first, then and now", JSON.stringify(F.frameChange(f)) === JSON.stringify({ lo: 1, hi: 2, first: 31, last: 6 }), F.frameChange(f));
  const rec = F.record(f, 5, (m) => `n${m}`);
  check("log: the kind, the frame, every finger; no approach note", rec.kind === "frame" && rec.frame.join() === "n64,n66,n67,n69" && rec.reps[0].f.join() === "0,2,33,10" && rec.from === undefined && rec.key === "G4D" && rec.done, rec);

  f = go(); // 2 4 1 3
  r = play(f, [note(66), note(67), note(69)]);
  check("another finger out of order: starts over, not a miss", f.reps.length === 0 && r.ev.map((e) => e.type).join() === "note,order" && f.step === 0 && f.phase === "quiet", r.ev);
  r = play(f, [rest(), ...tryIt(f, [0, 0, 0, 0])], r.t);
  check("and the next try counts", f.reps.length === 1 && f.reps[0].ok);
  f = go();
  r = play(f, [note(67), note(62), rest(), ...tryIt(f, [0, 0, 0, 0])]);
  check("anything before the first note isn't part of the try", f.reps.length === 1 && f.reps[0].ok && r.ev.every((e) => e.type !== "order"), r.ev);
  f = go();
  r = play(f, [note(66), rest(900), note(69), rest(900), note(64), rest(900), note(67), rest()]);
  check("a stop between the notes is fine", f.reps.length === 1 && f.reps[0].ok, f.reps);
  f = go();
  r = play(f, [note(66), note(69), rest(F.PAUSE_MS + 200)]);
  check("two seconds of silence in the middle drops the try", f.reps.length === 0 && f.step === 0 && f.phase === "play" && r.ev.some((e) => e.type === "pause"));
  f = go();
  r = play(f, [note(66), note(69), note(64), note(67, 80), rest()]);
  check("a finger past the next note's half-way mark: a miss, with that note", f.reps.length === 1 && !f.reps[0].ok && f.reps[0].wrong === 68 && f.last.at === G4, f.reps);
  check("the screen: the note to play, and the last one while it rings", F.showing(go(), null).it === Fs4 && (() => { const x = go(); play(x, tryIt(x, [0, 0, 0, 0]).slice(0, 4)); return F.showing(x, 67).it === G4 && F.showing(x, 67).held && F.showing(x, null).it === x.steps[0]; })());
  // The landing to score comes from the app (where the finger touched down), not from the steady pitch
  f = go(); let t = 0; const asked = [];
  for (const x of f.steps) for (let e = 0; e < 600; e += 20, t += 20) F.step(f, t, e >= 220 ? x.midi : null, true, (cur, prev, dev) => { asked.push([cur.finger, prev && prev.finger, dev]); return cur === G4 ? 40 : 0; });
  check("scored by the app's landing, asked once a note", asked.length === 4 && asked[1].join() === "4,2,0" && f.reps[0].f.join() === "0,0,40,0" && !f.reps[0].ok, { asked, reps: f.reps });

  // From a run's landings: the gap to work on
  const run = (o) => Object.entries(o).flatMap(([k, cs]) => cs.map((cents) => ({ item: { E: E4, F: Fs4, G: G4, A: A4d, D: D4 }[k], cents })));
  let g = F.frameGap(run({ E: [0, 2], F: [3, 5], G: [36, 38], A: [12, 10], D: [-40, -40] }), 25);
  check("run: the widest gap, and the finger to fix", g && g.lo === Fs4 && g.hi === G4 && g.err === 33 && g.it === G4 && g.n === 2, g);
  check("run: none inside the tolerance, or from a single landing", F.frameGap(run({ F: [0, 0], G: [20, 20] }), 25) === null && F.frameGap(run({ F: [0, 0], G: [40] }), 25) === null && F.frameGap(run({ F: [0, null], G: [40, 40] }), 25) === null);
}

console.log(fails ? `${fails} failed` : "fix: all passed");
process.exit(fails ? 1 : 0);
