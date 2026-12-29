// Run: node test/runs.test.js — which practice recordings stay, go, and travel (runs.js).
const { DAYS, RECENT, isKept, isOver, daysLeft, plan, spare, marks } = require("../runs.js");
let fails = 0;
const check = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.log(`FAIL ${name}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); } };
const DAY = 86400000, now = 1000 * DAY, none = { forget: [], up: [], keep: [] };
const x = (id, o = {}) => ({ id, t: id, meta: {}, kept: false, sent: true, audio: true, ...o });
const f = (id, o = {}) => ({ id: String(id), t: id, meta: { ex: "a" }, bytes: 9, type: "audio/mp4", ...o });
const go = (o) => { const { learn, ...p } = plan({ mine: [], files: [], deleted: [], now, ...o }); return { ...p, learn: learn.map((l) => l.id) }; };
const is = (name, o, want) => { const { learn = [], ...w } = want; check(name, go(o), { ...none, ...w, learn }); };
const A = now - 5 * DAY, B = now - 4 * DAY, OLD = now - (DAYS + 1) * DAY;

is("nothing anywhere", {}, {});
is("recorded here: upload, newest first", { mine: [x(A, { sent: false }), x(B, { sent: false })] }, { up: [B, A] });
is("recorded elsewhere: known here, and nothing is downloaded", { files: [f(A)] }, { learn: [A] });
is("on both", { mine: [x(A)], files: [f(A)] }, { learn: [A] });
is("deleted elsewhere", { mine: [x(A)], deleted: [{ id: String(A), t: now }] }, { forget: [A] });
is("an emptied server gets what is here again", { mine: [x(A), x(B, { audio: false })] }, { up: [A], forget: [B] });
is("its days are over: gone here too, sent or not", { mine: [x(OLD), x(OLD + 1, { sent: false })] }, { forget: [OLD, OLD + 1] });
is("preserved here before it was uploaded, and that took longer than its days", { mine: [x(OLD, { sent: false, want: true })] }, { up: [OLD] });
is("preserved here: tell the server", { mine: [x(A, { want: true })], files: [f(A)] }, { learn: [A], keep: [{ id: A, kept: true }] });
is("no longer preserved here: tell the server", { mine: [x(A, { kept: true, want: false })], files: [f(A, { kept: true })] }, { learn: [A], keep: [{ id: A, kept: false }] });
is("both devices preserved it: nothing to tell", { mine: [x(A, { want: true })], files: [f(A, { kept: true })] }, { learn: [A] });
check("as the server has it", plan({ mine: [], files: [f(A, { kept: true, until: 5 })], deleted: [], now }).learn[0], { id: A, t: A, meta: { ex: "a" }, bytes: 9, type: "audio/mp4", kept: true, sent: true });

check("what the player asked for counts before the server has it", [isKept(x(A)), isKept(x(A, { kept: true })), isKept(x(A, { want: true })), isKept(x(A, { kept: true, want: false }))], [false, true, true, false]);
check("days left", [0, 1, DAY - 1, DAY, 29.5 * DAY, 31 * DAY].map((d) => daysLeft(x(now - d), now)), [30, 30, 30, 29, 1, 0]);
check("over at the very end of its days", [isOver(x(now - DAYS * DAY + 1), now), isOver(x(now - DAYS * DAY), now), isOver(x(OLD, { kept: true }), now)], [false, true, false]);

const many = Array.from({ length: RECENT + 5 }, (_, i) => x(A + i));
check("audio stays here for the latest ones", spare(many), many.slice(0, 5).map((y) => y.id).reverse());
check("and for those the server doesn't have", spare(many.map((y, i) => (i === 1 ? { ...y, sent: false } : y))), [4, 3, 2, 0].map((i) => A + i));
check("nothing to drop", spare(many.map((y, i) => (i < 5 ? { ...y, audio: false } : y))), []);

const r = (id, ex, score, o = {}) => ({ id, t: id, meta: { ex, score, ...o } });
const tags = (l) => Object.fromEntries(marks(l));
check("first, best and latest of a drill", tags([r(3, "a", 0.7), r(2, "a", 0.9), r(1, "a", 0.5), r(4, "b", 1)]), { 1: ["first"], 2: ["best"], 3: ["latest"] });
check("one can be two of them", tags([r(1, "a", 0.5), r(2, "a", 0.9)]), { 1: ["first"], 2: ["best", "latest"] });
check("the same score: the faster one, then the smaller miss, then the later one", [
  tags([r(1, "a", 0.9, { bpm: 60 }), r(2, "a", 0.9, { bpm: 80 }), r(3, "a", 0.9, { bpm: 70 })])[2], tags([r(1, "a", 0.9, { avgAbs: 9 }), r(2, "a", 0.9, { avgAbs: 4 }), r(3, "a", 0.9, { avgAbs: 5 })])[2],
  tags([r(1, "a", 0.9), r(2, "a", 0.9), r(3, "a", 0.1)])[2]], [["best"], ["best"], ["best"]]);

console.log(fails ? `${fails} failed` : "runs: all passed");
process.exit(fails ? 1 : 0);
