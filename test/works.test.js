// Run: node test/works.test.js — checks the piece format, saving a piece, where it stands, its short session, and how it syncs.
const W = require("../works.js"), Sync = require("../sync.js");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };
const drill = (title) => ({ title, notes: [{ note: "A4", string: "A", finger: 0 }, { note: "B4", string: "A", finger: 1, position: 1 }] });
const piece = (extra = {}) => ({ format: W.FORMAT, title: "Concertino", composer: "Someone", key: "D major", passages: [
  { title: "Opening", bars: "1–4", drills: [drill("Conc 1 · bars 1–4"), drill("Conc 1b · the shift")] }, { title: "Second phrase", bars: "5–8", drills: [drill("Conc 2 · bars 5–8")] }], ...extra });

const ok = W.parseImport("Here you go:\n```json\n" + JSON.stringify(piece()) + "\n```");
check("reads a fenced piece", ok.errors.length === 0 && ok.work.passages.length === 2 && ok.drills.length === 3 && ok.work.passages[0].drills[1] === "Conc 1b · the shift", ok);
check("the format's own example is valid", W.parseImport(W.FORMAT_DOC.slice(W.FORMAT_DOC.indexOf("Example:"))).errors.length === 0, W.parseImport(W.FORMAT_DOC.slice(W.FORMAT_DOC.indexOf("Example:"))).errors);
const errs = (p, o) => W.parseImport(JSON.stringify(p), o).errors.join(" | ");
check("needs a title and passages", /title/.test(errs(piece({ title: "" }))) && /passages/.test(errs(piece({ passages: [] }))));
check("a bad drill is named", /passages\[0\]\.drills\[0\]\.notes/.test(errs(piece({ passages: [{ title: "x", drills: [{ title: "y", notes: [] }] }] }))), errs(piece({ passages: [{ title: "x", drills: [{ title: "y", notes: [] }] }] })));
check("an unknown title is refused, a known one taken", /isn't in My drills/.test(errs(piece({ passages: [{ title: "x", drills: ["Old"] }] }))) && errs(piece({ passages: [{ title: "x", drills: ["Old"] }] }), { known: ["Old"] }) === "");
const long = "A very long name for a concertino movement ";
check("titles that would share one record are refused", /too close/.test(errs(piece({ passages: [{ title: "x", drills: [drill(long + "1"), drill(long + "2")] }] }))));
check("a drill isn't a piece", /That's a drill/.test(errs({ format: "fingerboard-coach/drill@1", ...drill("x") })));

// Saving: a new piece, then a new version of it
const doc = { custom: [drill("Mine")], xp: 5 };
const a = W.install(doc, ok, 1000);
check("saved with its drills", !a.replaced && doc.works.length === 1 && doc.custom.length === 4 && doc.customMeta["Conc 1b · the shift"].added === 1000 && doc.xp === 5, doc);
const b = W.install(doc, W.parseImport(JSON.stringify(piece({ composer: "someone", goal: "Play it for the teacher" }))), 2000);
check("same piece: replaced, same id", b.replaced && doc.works.length === 1 && b.work.id === 1000 && b.work.added === 1000 && doc.customMeta["Conc 2 · bars 5–8"].added === 1000 && doc.custom.length === 4, doc.works);

// Where it stands
const recs = { "Conc 1 · bars 1–4": { best: 2, runs: 4, rhythm: { best: 66 } }, "Conc 1b · the shift": { best: 1, runs: 2 }, "Conc 2 · bars 5–8": { best: 0, runs: 1 } };
const p = W.progress(b.work, (t) => recs[t]);
check("clean at its lowest medal, with the passage's tempo", p.passages[0].status === "clean" && p.passages[0].medal === 1 && p.passages[0].bpm === 66, p);
check("tried is working; untouched is new", p.passages[1].status === "working" && p.clean === 1 && W.progress(b.work, () => undefined).passages[0].status === "new", p);

// The short session: play, fix one spot, play again
const [P1, P2] = b.work.passages, run = (t, title) => ({ t, title }), step = (pa, rs, fx = []) => W.session(pa, rs, fx).step;
check("starts with the passage", step(P1, []) === 1 && step(P1, [run(1, "Conc 1b · the shift")]) === 1);
check("then one spot: its other drill, or a fix", step(P1, [run(1, P1.drills[0])]) === 2 && step(P1, [run(1, P1.drills[0]), run(2, P1.drills[1])]) === 3 && step(P1, [run(1, P1.drills[0])], [{ t: 2 }]) === 3);
check("then the passage again", step(P1, [run(1, P1.drills[0]), run(3, P1.drills[0])], [{ t: 2 }]) === 4);
check("a fix before playing doesn't count", step(P1, [run(5, P1.drills[0])], [{ t: 2 }]) === 2);
check("one drill and nothing to fix: three times through", step(P2, [run(1, P2.drills[0]), run(2, P2.drills[0])]) === 2 && step(P2, [run(1, P2.drills[0]), run(2, P2.drills[0]), run(3, P2.drills[0])]) === 4);

// Several passages as one part
{
  const D = require("../drills.js"), n = (note, beats) => ({ note, string: "A", finger: { A4: 0, B4: 1, C5: 2, D5: 3 }[note], ...(note === "A4" ? {} : { position: 1 }), beats });
  const r = (rest) => ({ rest }), P = (title, bars) => ({ id: title, title, bars, drills: [title] });
  const labels = (w) => W.places(w).map((p) => p.label).join(" ");
  const w = { passages: [P("Opening", "1–4, 19–22"), P("Two", "5–6, 23-24"), P("Three", "7"), P("Four", "25–30")] };
  check("places: every time a passage comes, in playing order", labels(w) === "1–4 5–6 7 19–22 23-24 25–30" && W.places(w)[3].passage === 0 && W.places(w)[2].to === 7, W.places(w));
  check("places: no bar numbers, or numbers that start over: the piece's order", labels({ passages: [P("A"), P("B", "1–4")] }) === "A 1–4" && labels({ passages: [P("I", "1–8"), P("II", "9–12"), P("III", "1–4")] }) === "1–8 9–12 1–4");
  const pl = W.places(w);
  check("named by their bars", W.partName(pl.slice(0, 3)) === "Bars 1–7" && W.partName([pl[0], pl[2], pl[3]]) === "Bars 1–4, 7, 19–22" && W.partName([pl[2]]) === "Bar 7" && W.partName(W.places({ passages: [P("A"), P("B")] })) === "A + B");

  const pick = (label) => ({ label }), join = (...ds) => W.join(ds.map((d, i) => ({ pick: pick(String(i)), drill: { title: String(i), ...d } })), { title: "Part", key: "D major", bpm: 50 });
  const laid = (j) => D.toExercise(j.drill, W.PART).notes.map((x) => `${x.label}${x.oct}@${x.at}`).join(" ");
  // The first ends with the second's pickup: it's played once, and belongs to the second
  const a = { pickup: 0.5, notes: [n("A4", 0.5), n("B4", 3.5), n("D5", 0.5)] }, b = { pickup: 0.5, notes: [n("D5", 0.5), n("C5", 4)] };
  const ab = join(a, b);
  check("a shared pickup is played once", laid(ab) === "A4@-0.5 B4@0 D5@3.5 C5@4" && JSON.stringify(ab.parts.map((p) => [p.from, p.to])) === "[[0,2],[2,4]]" && ab.drill.pickup === 0.5 && ab.drill.bpm === 50, [laid(ab), ab.parts]);
  check("a short last bar is filled by the next pickup", laid(join({ notes: [n("A4", 2), n("B4", 1.5)] }, b)) === "A4@0 B4@2 D5@3.5 C5@4");
  check("a pickup that doesn't fit gets a bar of its own", laid(join({ notes: [n("A4", 2), n("B4", 2)] }, b)) === "A4@0 B4@2 D5@7.5 C5@8", laid(join({ notes: [n("A4", 2), n("B4", 2)] }, b)));
  check("same place, another note: both are played", laid(join({ notes: [n("A4", 3.5), n("B4", 0.5)] }, b)) === "A4@0 B4@3.5 D5@7.5 C5@8");
  const next = W.join([{ pick: { label: "1", from: 1, to: 1 }, drill: { notes: [n("A4", 2), n("B4", 2)] } }, { pick: { label: "2", from: 2, to: 2 }, drill: b }], { title: "Part", bpm: 50 });
  check("the very next bar, and the one before is full: no pickup, no extra bar", laid(next) === "A4@0 B4@2 C5@4" && next.parts[1].from === 2, laid(next));
  check("no pickup: on the next bar line, repeats written out", laid(join({ repeat: 2, notes: [n("A4", 1), n("B4", 1), r(0.5)] }, { notes: [n("C5", 4), n("D5", 4)] })) === "A4@0 B4@1 A4@2.5 B4@3.5 C5@8 D5@12", laid(join({ repeat: 2, notes: [n("A4", 1), n("B4", 1), r(0.5)] }, { notes: [n("C5", 4), n("D5", 4)] })));
  check("a longer pickup with a rest in it", laid(join({ notes: [n("A4", 2), n("B4", 1), r(0.5), n("D5", 0.5)] }, { pickup: 1, notes: [r(0.5), n("D5", 0.5), n("C5", 4)] })) === "A4@0 B4@2 D5@3.5 C5@4");
  check("another metre, or no rhythm: refused", /same metre/.test(join(a, { ...b, beatsPerBar: 3 }).error) && /written rhythm/.test(join(a, { notes: [{ note: "A4", string: "A", finger: 0 }, { note: "B4", string: "A", finger: 1, position: 1 }] }).error));
  const long = { notes: Array.from({ length: 60 }, (_, i) => n(i % 2 ? "A4" : "B4", 0.5)) };
  const six = join(long, long, long, long, long, long);
  check("longer than a drill may be, up to a limit", !six.error && six.drill.notes.filter((x) => !x.rest).length === 360 && /Take fewer/.test(join(...Array(7).fill(long)).error), six.error);
}

// Sync: a piece added by Claude while this device added another keeps both
const base = { works: [], custom: [] }, mine = JSON.parse(JSON.stringify(base)), theirs = JSON.parse(JSON.stringify(base));
W.install(mine, W.parseImport(JSON.stringify(piece({ title: "Mine", passages: [{ title: "x", drills: [drill("M1")] }] }))), 1);
W.install(theirs, ok, 2);
const m = Sync.merge3(base, mine, theirs);
check("sync keeps both pieces and their drills", m.works.length === 2 && m.custom.length === 4, m);

console.log(fails ? `works: ${fails} failed` : "works: all passed");
process.exit(fails ? 1 : 0);
