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

// Sync: a piece added by Claude while this device added another keeps both
const base = { works: [], custom: [] }, mine = JSON.parse(JSON.stringify(base)), theirs = JSON.parse(JSON.stringify(base));
W.install(mine, W.parseImport(JSON.stringify(piece({ title: "Mine", passages: [{ title: "x", drills: [drill("M1")] }] }))), 1);
W.install(theirs, ok, 2);
const m = Sync.merge3(base, mine, theirs);
check("sync keeps both pieces and their drills", m.works.length === 2 && m.custom.length === 4, m);

console.log(fails ? `works: ${fails} failed` : "works: all passed");
process.exit(fails ? 1 : 0);
