// Run: node test/staff.test.js — checks the treble staff: note placement, key signatures, accidentals and ledger lines.
const St = require("../staff.js"), S = require("../scales.js");
let fails = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
};
const sig = (tonic, type) => S.spell(tonic, S.SCALE_TYPES[type === "major" ? "major" : "natural"]).acc;
const sigText = (acc) => St.signature(acc).map((a) => "CDEFGAB"[a.letter] + (a.acc > 0 ? "♯" : "♭") + "@" + a.step);
const N = (txt) => { const m = txt.match(/^([A-G])(♯|♭|𝄪|𝄫)?(\d)$/); return { label: m[1] + (m[2] || ""), oct: +m[3] }; };

eq("E4 is the bottom line, F5 the top", [St.parse(N("E4")).step, St.parse(N("F5")).step], [30, 38]);
eq("B♭4 sits on the middle line", St.parse(N("B♭4")), { letter: 6, acc: -1, step: 34 });
// B♯ and C♭ are written in the octave of their letter, the way scales.js spells them
eq("B♯ written octave", St.parse({ label: "B♯", oct: 4 }).step, 34);

eq("G major: F♯ on the top line", sigText(sig("G", "major")), ["F♯@38"]);
eq("D major", sigText(sig("D", "major")), ["F♯@38", "C♯@35"]);
eq("E♭ major", sigText(sig("Eb", "major")), ["B♭@34", "E♭@37", "A♭@33"]);
eq("C♯ minor uses the natural-minor signature (E major's)", sigText(sig("C#", "harmonic")), ["F♯@38", "C♯@35", "G♯@39", "D♯@36"]);
eq("A minor has none", sigText(sig("A", "natural")), []);
eq("F♯ major: six sharps", sigText(sig("F#", "major")).length, 6);

// Every built drill: notes that match the key signature carry no accidental
for (const [tonic, type] of [["G", "major"], ["Bb", "major"], ["E", "natural"]]) {
  const ds = S.buildDrills({ tonic, type, strings: ["G", "D", "A", "E"], positions: [1, 3, 5] });
  const shift = ds.find((d) => d.id === "shift");
  eq(`${tonic} ${type}: no accidentals in the scale`, St.accidentals(shift.notes, sig(tonic, type)).filter((a) => a !== null), []);
}

// A melodic minor: G♯ and F♯ going up, courtesy naturals coming down
const am = S.buildDrills({ tonic: "A", type: "melodic", strings: ["A", "E"], positions: [1] }).find((d) => d.id === "p1-AE");
const shown = (notes, acc) => notes.map((n, i) => (acc[i] === null ? "" : `${n.label}${n.oct}:${acc[i]}`)).filter(Boolean);
eq("A melodic minor", shown(am.notes, St.accidentals(am.notes, sig("A", "melodic"))), ["F♯5:1", "G♯5:1", "G5:0", "F5:0"]);

// D harmonic minor: C♯ against the B♭ signature, shown every time (no barlines to carry it)
const dh = ["D5", "E5", "F5", "G5", "A5", "B♭5", "C♯6", "D6", "C♯6", "B♭5"].map(N);
eq("D harmonic minor", shown(dh, St.accidentals(dh, sig("D", "harmonic"))), ["C♯6:1", "C♯6:1"]);
const back = ["C♯5", "C5", "C♯5", "C♯4"].map(N);
eq("courtesy back to the signature, per line", St.accidentals(back, sig("D", "natural")), [1, 0, 1, 1]);
eq("no key: naturals plain, accidentals shown", St.accidentals(["F5", "F♯5", "F5", "B♭4"].map(N), null), [null, 1, 0, -1]);

// Ledger lines: G3 has two below (C4, A3), A5 one above, B6 five above; the staff makes room
const ll = (txt) => (St.render([N(txt)]).body.match(/class="ll"/g) || []).length;
eq("ledger lines", ["G3", "C4", "D4", "F5", "A5", "C6", "B6"].map(ll), [2, 1, 0, 0, 1, 2, 5]);
const tall = St.render(["G3", "B6"].map(N)), short = St.render(["G4"].map(N));
eq("staff grows to fit", tall.height > short.height, true);
eq("note centres step evenly", [tall.x(1) - tall.x(0) > 0, tall.width > tall.x(1)], [true, true]);
eq("key signature drawn in the head", (St.render([N("G4")], { sigAcc: sig("D", "major") }).head.match(/<path/g) || []).length, 3);

// ---------- Rhythm drills written out as sheet music (all made up) ----------
// "A4:1 r:.5 B4:1/3" → the notes with their place and length in beats, as drills.js lays them out
const tune = (txt) => {
  let at = 0;
  const items = [];
  for (const w of txt.split(" ")) {
    const [n, l] = w.split(":"), [a, b = 1] = l.split("/").map(Number), beats = Math.round((a / b) * 12) / 12;
    if (n !== "r") items.push({ ...N(n), at, beats });
    at += beats;
  }
  return [items, at];
};
// The written notes and rests as text: 4 = quarter, . = dotted, t = in a triplet, ~ = tied to the next, r = a rest
const NAMES = { 3: "16", 4: "8t", 6: "8", 8: "4t", 9: "8.", 12: "4", 18: "4.", 24: "2", 36: "2.", 48: "1" };
const written = (txt, bar = 4) => { const [items, total] = tune(txt), els = St.notate(items, { bar, total }); return els && els.map((e) => (e.i === null ? "r" : "") + NAMES[e.len] + (e.tie ? "~" : "")).join(" "); };
eq("each value is itself", written("A4:4 A4:3 A4:1 A4:2 A4:1.5 A4:.5 A4:.75 A4:.25 A4:3"), "1 2. 4 2 4. 8 8. 16 2.");
eq("a note over the bar line is tied", written("A4:3 B4:2 A4:3"), "2. 4~ 4 2.");
eq("lengths without a value of their own are tied", written("A4:2.5 B4:1.25 C5:.25"), "2~ 8 8~ 8. 16");
eq("plain syncopation stays whole", written("A4:.5 B4:1 A4:.5 B4:2"), "8 4 8 2");
eq("a 16th's syncopation over the beat shows the beat", written("A4:.75 B4:.5 A4:.75 B4:2"), "8. 16~ 16 8. 2");
eq("triplets", written("A4:1/3 B4:1/3 C5:1/3 A4:2/3 B4:1/3 A4:2"), "8t 8t 8t 4t 8t 2");
eq("rests don't hide the beat", written("A4:.25 r:1.75 A4:1 r:1"), "16 r16 r8 r4 4 r4");
eq("a rest inside a triplet", written("A4:1/3 r:1/3 B4:1/3 A4:3"), "8t r8t 8t 2.");
eq("a whole bar's rest is one rest, in 3/4 too", [written("A4:4 r:4 A4:4"), written("A4:3 r:3 A4:3", 3)], ["1 r1 1", "2. r2. 2."]);
eq("rests before a first note are written", written("r:3 A4:1 B4:4"), "r2 r4 4 1");
{
  // A pickup: a short bar before the first one, then bars as usual
  const at = (list, from) => { let t = from; return list.map(([n, beats]) => { const x = { ...N(n), at: t, beats }; t += beats; return x; }); };
  const up = at([["A4", 0.5], ["B4", 1], ["C5", 3], ["A4", 0.5], ["B4", 3.5]], -0.5), els = St.notate(up, { bar: 4, total: 8, pickup: 0.5 });
  eq("a pickup is written as it is, without rests", els.map((e) => [e.at, NAMES[e.len], e.tie || false]), [[-6, "8", false], [0, "4", false], [12, "2.", false], [48, "8", false], [54, "8", true], [60, "2.", false]]);
  const svg = St.render(up, { rhythm: { bar: 4, total: 8, pickup: 0.5 } }).body;
  eq("its bar line comes right after it", (svg.match(/class="bl"/g) || []).length, 3); // after the pickup, after bar 1, and the thin one of the end
  const two = St.notate(at([["A4", 0.5], ["B4", 0.5], ["C5", 4]], -1), { bar: 4, total: 4, pickup: 1 });
  eq("two 8ths before the bar line are beamed", St.beams ? St.beams(two).length : 1, 1);
}
eq("a length that can't be written: null", St.notate([{ ...N("A4"), at: 0, beats: 5 / 12 }], { bar: 4, total: 5 / 12 }), null);
// Whatever is written adds up to the drill, and never crosses a bar line
for (const [txt, bar] of [["A4:2.5 B4:3.75 C5:.75 D5:1", 4], ["A4:1.5 B4:1.5 r:2.25 C5:.75", 3], ["A4:1/3 B4:5/3 C5:2 D5:1.75 r:.25", 2]]) {
  const [items, total] = tune(txt), els = St.notate(items, { bar, total });
  eq(`adds up: ${txt}`, [els.reduce((s, e) => s + e.len, 0), els.every((e) => Math.floor(e.at / (bar * 12)) === Math.floor((e.at + e.len - 1) / (bar * 12)))], [Math.round(total * 12), true]);
}

const beamed = (txt) => { const [items, total] = tune(txt), els = St.notate(items, { bar: 4, total }); return St.beams(els).map((g) => g.map((e) => NAMES[e.len]).join("")); };
eq("beams follow the beat", beamed("A4:.25 B4:.25 A4:.25 B4:.25 A4:.5 B4:.5 A4:.75 B4:.25 A4:1"), ["16161616", "88", "8.16"]);
eq("a rest or a quarter ends a beam; one note alone has none", beamed("A4:.5 r:.5 A4:.25 r:.25 B4:.5 A4:1 B4:1"), []);

const sheet = (txt, bar = 4, key = null) => { const [items, total] = tune(txt); return St.render(items, { sigAcc: key, rhythm: { bar, total } }); };
const count = (svg, re) => (svg.match(re) || []).length;
const two = sheet("A4:.25 B4:.25 A4:.25 B4:.25 A4:1 B4:2 A4:4");
eq("16ths have two beams, bar lines and an end bar, a stem on all but the whole note", [count(two.body, /class="bm"/g), count(two.body, /class="bl/g), count(two.body, /class="st"/g)], [1 + 3, 1 + 2, 6]);
eq("one group per note, also when it's written as two tied ones", [count(sheet("A4:3 B4:2 A4:3").body, /class="sn"/g), count(sheet("A4:3 B4:2 A4:3").body, /class="ti"/g)], [3, 1]);
eq("time signature in the head: clef, two digits", [count(two.head, /<path/g), count(sheet("A4:3", 3, sig("D", "major")).head, /<path/g)], [3, 5]);
eq("note centres go up", [...Array(6)].map((_, i) => two.x(i + 1) > two.x(i)), Array(6).fill(true));
eq("no rhythm: no stems, bar lines or time signature", count(St.render([N("A4")]).body + St.render([N("A4")]).head, /class="(st|bl|bm)"/g), 0);
// In print an accidental lasts to the end of its bar; the next bar gets a courtesy accidental
const [acc] = tune("G♯4:1 A4:1 G♯4:1 G4:1 G4:1 G♯4:1 G♯4:2 G4:4");
eq("accidentals by the bar", St.accidentals(acc, sig("D", "major"), (it) => Math.floor(it.at / 4)), [1, null, null, 0, null, 1, null, 0]);
// ---------- 3/8 and 6/8: a beat is an 8th, and three of them make a group ----------
const written8 = (txt, bar = 6) => { const [items, total] = tune(txt), els = St.notate(items, { bar, total, unit: 8 }); return els && els.map((e) => (e.i === null ? "r" : "") + NAMES[e.len] + (e.tie ? "~" : "")).join(" "); };
eq("6/8: values", written8("A4:1.5 B4:.5 A4:1 B4:2 A4:1 B4:3 A4:3 B4:6"), "8. 16 8 4 8 4. 4. 2.");
eq("3/8: a whole bar is a dotted quarter", written8("A4:3 B4:1 C5:2 B4:2 r:1 r:3", 3), "4. 8 4 4 r8 r4.");
eq("a note over the middle of 6/8 is tied there", written8("A4:2 B4:2 A4:2"), "4 8~ 8 4");
eq("four 8ths are a dotted quarter and an 8th", written8("A4:4 B4:2"), "4.~ 8 4");
eq("6/8: rests keep the two halves apart", [written8("A4:1 r:5"), written8("r:4 A4:2")], ["8 r8 r8 r4 r8", "r4 r8 r8 4"]);
eq("a 32nd, or a triplet of three 8ths' time, isn't written", [written8("A4:.25 B4:5.75"), written8("A4:2/3 B4:2/3 C5:2/3 A4:4")], [null, null]);
const beamed8 = (txt, bar) => { const [items, total] = tune(txt), r = { bar, total, unit: 8 }; return St.beams(St.notate(items, r), St.metre(r)).map((g) => g.map((e) => NAMES[e.len]).join("")); };
eq("beams join three 8ths", [beamed8("A4:1 B4:1 A4:1 B4:1.5 A4:.5 B4:1", 6), beamed8("A4:.5 B4:.5 A4:.5 B4:.5 A4:.5 B4:.5 A4:1 B4:1 A4:1", 3)], [["888", "8.168"], ["161616161616", "888"]]);
const sheet8 = (() => { const [items, total] = tune("A4:3 B4:3"); return St.render(items, { rhythm: { bar: 6, total, unit: 8 } }); })();
eq("6 over 8 in the head", count(sheet8.head, /<path/g) === 3 && sheet8.head !== sheet("A4:3 B4:3", 6).head, true);

// ---------- Slurs ----------
// "D5:1( C5:1 D5:1)": the notes from ( to ) are in one bow
const bowed = (txt, rhythm = {}) => {
  const [items, total] = tune(txt.replace(/[()]/g, "")), ws = txt.split(" ").filter((w) => w[0] !== "r");
  let on = false;
  ws.forEach((w, i) => { if (w.includes("(")) on = true; if (w.includes(")")) on = false; if (on) items[i].slur = true; });
  return [items, { bar: 4, total, ...rhythm }];
};
const slurs = (svg) => [...svg.matchAll(/class="ti slur" d="M([-\d.]+) ([-\d.]+)C([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)/g)].map((m) => m.slice(1).map(Number));
const two4 = bowed("D5:1( E5:1) F5:1( E5:1 D5:1) C5:3");
eq("from the first note of a bow to its last", St.slurs(two4[0]), [[0, 1], [2, 4]]);
const above = slurs(St.render(two4[0], { rhythm: two4[1] }).body), below = slurs(St.render(...((b) => [b[0], { rhythm: b[1] }])(bowed("E4:1( F4:1 G4:1 E4:1)"))).body);
eq("one arc each: above notes with stems down, below notes with stems up", [above.length, above.every((a) => a[3] < a[1]), below.length, below[0][3] > below[0][1]], [2, true, 1, true]);
eq("stems both ways: above", ((a) => a[0][3] < a[0][1])(slurs(St.render(...((b) => [b[0], { rhythm: b[1] }])(bowed("B4:1( F4:1) A4:2"))).body)), true);
// The arc clears every notehead under it, also when a middle note is the highest
{
  const [items, rhythm] = bowed("C5:1( G5:1 C5:1) C5:1"), svg = St.render(items, { rhythm }).body, [x0, y0, , c, , , x1] = slurs(svg)[0];
  const heads = [...svg.matchAll(/translate\(([\d.]+) ([\d.]+)\) scale\([\d.]+\)" d="M140 180C268/g)].map((m) => [+m[1] + 5.9, +m[2]]), t = (heads[1][0] - x0) / (x1 - x0), y = y0 + (c - y0) * 3 * t * (1 - t);
  eq("over the highest note", [heads.length, y < heads[1][1] - 6], [4, true]);
}
eq("a slur over a tie or without a rhythm", [slurs(St.render(...((b) => [b[0], { rhythm: b[1] }])(bowed("A4:3( B4:2 A4:1) A4:2"))).body).length, slurs(St.render(bowed("A4:1( B4:1) C5:1")[0]).body).length], [1, 1]);
eq("no slurs, no arcs", slurs(two.body).length, 0);

// Every rhythm pack that comes with the app can be written out
const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "../packs"), D = require("../drills.js");
const unwritten = [];
let packs = 0;
for (const f of fs.readdirSync(dir).filter((x) => x !== "index.json" && x.endsWith(".json"))) for (const d of D.parseImport(fs.readFileSync(path.join(dir, f), "utf8")).drills) {
  const ex = D.toExercise(d);
  if (!ex.rhythm) continue;
  packs++;
  if (!St.notate(ex.notes, ex.rhythm)) unwritten.push(d.title);
}
eq("the app's rhythm packs", [packs > 0, unwritten], [true, []]);

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("staff: all passed");
