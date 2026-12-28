// Run: node test/compare.test.js — a rhythm run next to the page: the numbers under each note, and cutting its recording.
const C = require("../compare.js");
const R = require("../rhythm.js");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"], name = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);

// ---------- Under each note ----------
// Five notes at 60 BPM, scored by the app's own scorer: good, sharp and early, late, a wrong note, one not played
const exp = [[69, 1, "A"], [71, 1, "B"], [73, 1, "C♯"], [74, 1, "D"], [76, 2, "E"]].reduce((a, [midi, beats, label]) => [...a, { midi, beats, label, oct: 4 + (midi > 71), at: a.length ? a[a.length - 1].at + a[a.length - 1].beats : 0 }], []);
const played = [[0, 900, 69, 4], [910, 900, 71, 33], [2150, 700, 73, -12], [3000, 900, 75, 0], [4000, 900, 76, 3]].map(([t, dur, midi, cents]) => ({ t, dur, midi, cents }));
const o = { tol: 15, tolMs: 100, holdFrac: 0.85, name };
const cells = (det) => C.cells(R.score(exp, det, { t0: 0, beatMs: 1000, tol: 15, tolMs: 100, holdFrac: 0.85 }).notes, o);
const c = cells(played), text = (k) => c.map((x) => (x[k] ? x[k].text : null)).join(" "), cls = (k) => c.map((x) => (x[k] ? x[k].cls : null)).join(" ");
check("pitch: arrows and cents", text("pitch") === "↑4 ↑33 ↓12 E♭5 ↑3", text("pitch"));
check("pitch: colours", cls("pitch") === "ok bad ok bad ok", cls("pitch"));
check("time: arrows and ms", text("time") === "0 ←90 →150 0 0", text("time"));
check("time: colours", cls("time") === "ok ok near ok ok", cls("time"));
check("held: only the note cut short", text("held").trim() === "45%" && c.slice(0, 4).every((x) => x.held === null), c.map((x) => x.held));
check("in words", c[1].say === "B4: 33¢ sharp, 90 ms early." && c[3].say === "D5: you played E♭5, exactly on time." && c[4].say === "E5: 3¢ sharp, exactly on time, held 45% of its length.", c.map((x) => x.say));
const gone = cells(played.slice(0, 3));
check("not heard", gone[4].pitch.text === "×" && gone[4].time.text === "" && gone[4].say === "E5: not heard.", gone[4]);
const quick = cells([{ ...played[0], cents: null }, ...played.slice(1)]);
check("too short to measure: neither good nor bad", quick[0].pitch.text === "?" && quick[0].pitch.cls === "none", quick[0]);
// Every note the scorer fails has a reason under it
const scored = R.score(exp, played, { t0: 0, beatMs: 1000, tol: 15, tolMs: 100, holdFrac: 0.85 }).notes;
check("a failed note always shows why", scored.every((x, i) => x.ok || [c[i].pitch, c[i].time, c[i].held].some((v) => v && (v.cls === "bad" || v.cls === "near"))));

// ---------- The recording ----------
const rate = 1000, ramp = (n, from) => Float32Array.from({ length: n }, (_, i) => from + i);
const chunks = [{ t: 10, x: ramp(100, 0) }, { t: 10.1, x: ramp(100, 100) }, { t: 10.3, x: ramp(100, 300) }]; // a gap at 10.2–10.3
const x = C.cut(chunks, rate, 10.05, 10.35);
check("cut: starts at its time", x.length === 300 && x[0] === 50 && x[60] === 110, [x.length, x[0], x[60]]);
check("cut: a gap stays silent and keeps the time", x[149] === 199 && x[150] === 0 && x[249] === 0 && x[250] === 300 && x[299] === 349, [x[149], x[150], x[249], x[250], x[299]]);
const early = C.cut(chunks, rate, 9.9, 10.05);
check("cut: before the recording is silence", early[99] === 0 && early[101] === 1 && early[149] === 49, [early[99], early[101], early[149]]);
check("cut: nothing recorded", C.cut([], rate, 0, 1).every((v) => v === 0));
const quiet = Float32Array.from({ length: 16000 }, (_, i) => 0.01 * Math.sin(i / 7));
quiet[1600] = 1; // one knock
check("gain: from the playing, not a knock", Math.abs(C.gain(quiet) - 35) < 2, C.gain(quiet));
check("gain: silence isn't blown up without end", C.gain(new Float32Array(1000)) === 40);

console.log(fails ? `\n${fails} failure(s)` : "compare: all passed");
process.exit(fails ? 1 : 0);
