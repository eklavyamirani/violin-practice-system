// Run: node test/mirror.test.js — which recordings go where (mirror.js), and the Ear tab's notes as WAV files.
const { plan, toWav, fromWav } = require("../mirror.js");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };
const DAY = 86400000, now = 100 * DAY, none = { forget: [], down: [], up: [], drop: [] };
const go = (o) => { const p = plan({ local: [], remote: [], deleted: [], now, ...o }); return { ...p, down: p.down.map((x) => x.id) }; };
const is = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify({ ...none, ...want }), got);

is("nothing anywhere", go({}), {});
is("new here: upload, newest first", go({ local: [{ id: 1, t: 1 }, { id: 3, t: 3 }, { id: 2, t: 2 }] }), { up: ["3", "2", "1"] });
is("new there: download, newest first", go({ remote: [{ id: "1", t: 1, stored: now }, { id: "2", t: 2, stored: now }] }), { down: ["2", "1"] });
is("on both: nothing", go({ local: [{ id: 1, t: 1 }], remote: [{ id: "1", t: 1, stored: 0 }] }), {});
is("recorded again here", go({ local: [{ id: "69A", t: 9 }], remote: [{ id: "69A", t: 5, stored: now }] }), { up: ["69A"] });
is("recorded again there", go({ local: [{ id: "69A", t: 5 }], remote: [{ id: "69A", t: 9, stored: now }] }), { down: ["69A"] });
is("deleted elsewhere: forget it", go({ local: [{ id: 1, t: 1 }], deleted: [{ id: "1", t: 50 }] }), { forget: ["1"] });
is("deleted elsewhere, then recorded again here", go({ local: [{ id: "69A", t: 60 }], deleted: [{ id: "69A", t: 50 }] }), { up: ["69A"] });
is("an emptied server gets everything again, and nothing is deleted here", go({ local: [{ id: 1, t: 1 }, { id: 2, t: 2 }] }), { up: ["2", "1"] });
is("a cleared browser gets everything again, and nothing is deleted there", go({ remote: [{ id: "1", t: 1, stored: 0 }] }), { down: ["1"] });
const wanted = (id) => id === "1";
is("off the list of pieces: not uploaded, not downloaded, dropped after a day",
  go({ wanted, local: [{ id: 5, t: 5 }], remote: [{ id: "1", t: 1, stored: 0 }, { id: "2", t: 2, stored: now - DAY - 1 }, { id: "3", t: 3, stored: now - DAY + 1 }] }), { down: ["1"], drop: ["2"] });
is("off the list but still here: only a deletion on the server removes it", go({ wanted: () => false, local: [{ id: 5, t: 5 }] }), {});

const pcm = Int16Array.from({ length: 1001 }, (_, i) => Math.round(32767 * Math.sin(i / 7))), w = toWav(pcm, 44100), back = fromWav(w);
check("a note survives as WAV", back.rate === 44100 && back.pcm.length === 1001 && back.pcm.every((v, i) => v === pcm[i]));
check("the full range survives", fromWav(toWav(Int16Array.of(-32768, 32767, 0), 48000)).pcm.join() === "-32768,32767,0");
check("anything else is refused", [new ArrayBuffer(0), new ArrayBuffer(200), w.slice(0, 900), new TextEncoder().encode("<html>".repeat(20)).buffer].every((b) => fromWav(b) === null));

console.log(fails ? `${fails} failed` : "mirror: all passed");
process.exit(fails ? 1 : 0);
