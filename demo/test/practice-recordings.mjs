// Run: npm --prefix demo ci; npm --prefix mcp ci; node demo/test/practice-recordings.mjs [--engine webkit] [--part 1|2|3|4] [--shots <dir>]
// Recordings of practice runs, end to end (demo/test/devices.mjs has the setup). Part 1:
//  1. A finished run is recorded: it plays from the results, and is on the server with what it was. Listening doesn't start a run.
//  2. A run that is stopped or restarted leaves no recording. Signed out, nothing is recorded.
//  3. Another device lists it without loading its audio; ▶ Listen loads that one, once, and it's the same recording.
//  4. Preserved on one device: preserved on the others. Deleted there: gone here, and from the server. Offline too.
// Part 2, with recordings of many days:
//  5. This device keeps the audio of the latest 20 only; an older one still plays, from the server, and not offline.
//  6. First, best and latest of a drill; one drill's recordings; a day deleted without its preserved ones.
//  7. After 30 days they are gone here and there, and the preserved one stays, until it isn't preserved any more.
// Part 3:
//  8. Someone else sees none of them, also in the same browser. An emptied server gets back what is here.
//  9. A full server: the app says what is only here. A browser that can't record still scores the run.
// Part 4:
// 10. A recording that plays from the results stops when they go away, whichever way, before the next run listens.
import fs from "node:fs";
import path from "node:path";
import { setUp } from "./devices.mjs";

const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const SHOTS = opt("--shots"), PART = opt("--part"), engine = opt("--engine") || "chromium";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const { DIR, wav, check, failed, world, idp, store, device: open, audioFiles, close } = await setUp("practice-recordings", { engine, limits: { maxPerson: 60e6 } });
const TUNE = wav("tune", Array.from({ length: 160 }, (_, i) => ({ midi: [69, 71, 73, 74][i % 4], cents: 2, sec: 0.5 })));
const DRILL = { drills: [{ title: "Made-up four", key: "D major", notes: [["A4", 0], ["B4", 1], ["C#5", 2], ["D5", 3]].map(([note, finger]) => ({ note, string: "A", finger, ...(finger ? { position: 1 } : {}) })) }] };
const SIM = engine === "webkit", DAY = 86400000, now = Date.now();

async function device(sub, o) {
  const page = await open(sub, TUNE, { query: SIM ? "?sim" : "", ...o });
  await page.evaluate((t) => { importDrills(t); DB.settings.mode = "flow"; practiceDrill(DrillIO.toExercise(DB.custom[0]).id); save(); }, JSON.stringify(DRILL));
  page.setDefaultTimeout(10000);
  page.tab = async (t) => { if (await page.isVisible("#rClose")) await page.click("#rClose"); await page.click(`.tabs button[data-tab="${t}"]`); };
  // The simulator plays the note that's asked for, and goes on with the first one after the run
  if (SIM) await page.evaluate(() => { $("#simPanel").hidden = true; setInterval(() => { if (ctx) { simOsc.frequency.setValueAtTime(midiFreq(run ? run.seq[run.idx].midi : 69), ctx.currentTime); simGain.gain.setValueAtTime(0.3, ctx.currentTime); } }, 300); });
  page.play = async () => { await page.tab("practice"); await page.click("#startBtn"); await page.waitForFunction(() => !run && !$("#results").hidden, null, { timeout: 20000 }); };
  page.runs = () => page.evaluate(() => Runs.list().map((x) => ({ id: x.id, sent: x.sent, audio: x.audio, kept: Runs.isKept(x), meta: x.meta })));
  page.rows = () => page.$$eval("#recList .drow", (l) => l.map((r) => r.innerText.replace(/\s+/g, " ")));
  page.note = async () => { await page.waitForFunction(() => $("#recNote").textContent); return page.textContent("#recNote"); };
  page.hash = (id) => page.evaluate(async (x) => { const b = await (await Runs.audio(x)).arrayBuffer(); return [b.byteLength, ...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].join(); }, id);
  page.act = async (act, id) => page.click(`#recList .drow${id ? `[data-id="${id}"]` : ""} [data-act="${act}"]`);
  page.shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engine}-${name}.png`) }); };
  return page;
}
const loads = () => world.requests.filter((r) => /^GET \/files\/runs\//.test(r));
const playing = (page, sel) => page.waitForFunction((s) => { const a = $(s); return a && !a.paused && a.currentTime > 0.3; }, sel, { timeout: 8000 }).then(() => true, () => false);

// As if practised over the last days: 3 a day for 9 days, of two drills; made-up sound, each different
const seed = (page, n, o = {}) => page.evaluate(async ({ n, now, o }) => {
  for (let i = 0; i < n; i++) {
    const t = now - Math.floor(i / 3) * 86400000 - (i % 3) * 60000 - 3600000;
    await Runs.add({ id: t, sub: Sync.person(), blob: new Blob([new Uint8Array(3000 + i).fill(i)], { type: "audio/mp4" }), meta: { ex: i % 3 ? "x" : "y", label: i % 3 ? "Drill X" : "Drill Y", mode: "tempo", bpm: 60, score: ((i * 7) % 10) / 10, avgAbs: 5, sec: 20, ...o } });
  }
}, { n, now, o });

async function part1() {
  const ipad = await device("me");
  await ipad.play();
  await ipad.waitForSelector("#runRec audio");
  const [one] = await ipad.runs();
  check("1. the run was recorded", !!one && one.meta.label.includes("Made-up four") && one.meta.mode === "flow" && one.meta.sec >= 1 && one.meta.score >= 0, one);
  check("1. the results say so", /☆ Preserve Recorded: deleted in 30 days\./.test((await ipad.innerText("#runRec")).replace(/\s+/g, " ")), await ipad.innerText("#runRec"));
  await ipad.evaluate(() => { DB.settings.handsFree = true; return $("#runRec audio").play(); });
  check("1. and play it", await playing(ipad, "#runRec audio"));
  const sound = await ipad.evaluate(async (id) => { const c = new OfflineAudioContext(1, 1, 48000), b = await c.decodeAudioData(await (await Runs.audio(id)).arrayBuffer()), d = b.getChannelData(0); return { sec: b.duration, loud: Math.max(...Array.from({ length: 2000 }, (_, i) => Math.abs(d[Math.floor((i * d.length) / 2000)]))) }; }, one.id);
  check("1. the violin is on it, for as long as the run took", sound.loud > 0.02 && Math.abs(sound.sec - one.meta.sec) < 1.5, [sound, one.meta.sec]);
  await ipad.waitForTimeout(2500); // the tune goes on, with the drill's first note in it
  check("1. listening doesn't start a run", await ipad.evaluate(() => !run && !$("#results").hidden));
  await ipad.shot("1-results");
  await ipad.evaluate(() => { DB.settings.handsFree = false; });
  await ipad.sync();
  check("1. it's on the server", audioFiles("runs").join() === String(one.id) && (await ipad.runs())[0].sent, [audioFiles("runs"), await ipad.runs()]);

  await ipad.evaluate(() => { $("#results").hidden = true; startRun(); });
  await ipad.waitForTimeout(700);
  await ipad.evaluate(() => startRun()); // Restart
  await ipad.waitForTimeout(700);
  await ipad.click("#stopBtn");
  await ipad.waitForTimeout(400);
  check("2. stopped or restarted: no recording", (await ipad.runs()).length === 1);
  const out = await device(null);
  await out.evaluate(() => { window.__recs = 0; const R = MediaRecorder; window.MediaRecorder = class extends R { constructor(...a) { super(...a); window.__recs++; } }; });
  await out.play();
  await out.tab("recordings");
  await out.note();
  check("2. signed out: nothing is recorded, and the page says why", (await out.evaluate(() => window.__recs)) === 0 && !(await out.$("#runRec")) && /Sign in.*Signed out, nothing is recorded\./.test(await out.note()) && !(await out.rows()).length, [await out.evaluate(() => [window.__recs, !!$("#runRec")]), await out.note(), await out.rows()]);
  await out.context().close();

  const phone = await device("me");
  await phone.tab("recordings");
  await phone.waitForSelector("#recList .drow");
  const row = (await phone.rows())[0];
  check("3. another device lists it", /Made-up four .*Flow · \d+% · [\d.]+¢ average miss · 0:\d\d · \d+ KB · deleted in 30 days ▶ Listen ☆ Preserve Delete/.test(row), row);
  check("3. without loading it", !loads().length && !(await phone.runs())[0].audio, loads());
  await phone.shot("3-recordings");
  await phone.act("play");
  check("3. ▶ Listen loads and plays it", await playing(phone, "#recAudio"));
  await phone.act("play");
  await phone.waitForFunction(() => $("#recAudio").paused);
  await phone.act("play"); await playing(phone, "#recAudio");
  check("3. once", loads().length === 1, loads());
  check("3. the same recording", (await phone.hash(one.id)) === (await ipad.hash(one.id)));
  await phone.tab("piece");
  check("3. leaving the page stops it", await phone.evaluate(() => $("#recAudio").paused));
  await phone.tab("recordings");

  await phone.act("keep"); await phone.sync();
  await ipad.tab("recordings"); // looks at once, not with the next sync
  await ipad.waitForFunction(() => Runs.list()[0].kept, null, { timeout: 5000 }).catch(() => {});
  check("4. preserved on one device: on the others too", /preserved ▶ Listen ★ Preserved/.test((await ipad.rows())[0]), await ipad.rows());
  await ipad.play(); await ipad.waitForSelector("#runRec audio");
  await ipad.click('#runRec [data-act="keep"]');
  check("4. from the results", /★ Preserved Recorded: preserved\./.test((await ipad.innerText("#runRec")).replace(/\s+/g, " ")), await ipad.innerText("#runRec"));
  await ipad.sync(); await phone.sync();
  check("4. it goes up as preserved", (await phone.runs()).length === 2 && (await phone.runs()).every((x) => x.kept), await phone.runs());
  await phone.context().setOffline(true);
  await phone.act("del", one.id); // deleted, and the other one no longer preserved, without a connection
  check("4. the question says from where", /preserved recording here, on the server and on your other devices/.test(phone.asked), phone.asked);
  await phone.act("keep");
  check("4. offline: done here", (await phone.rows()).length === 1 && /deleted in 30 days/.test((await phone.rows())[0]) && audioFiles("runs").length === 2, await phone.rows());
  await phone.context().setOffline(false);
  await phone.sync(); await ipad.sync();
  const left = await ipad.runs();
  check("4. online again: everywhere", left.length === 1 && !left[0].kept && left[0].id !== one.id && audioFiles("runs").join() === String(left[0].id), [left, audioFiles("runs")]);
}

async function part2() {
  const ipad = await device("me");
  await seed(ipad, 27); await ipad.sync();
  const mine = await ipad.runs();
  check("5. all on the server, and the audio of the latest 20 here", audioFiles("runs").length === 27 && mine.every((x, i) => x.sent && x.audio === i < 20), mine.map((x) => [x.sent, x.audio]));
  world.requests.length = 0;
  await ipad.tab("recordings");
  await ipad.waitForSelector("#recList .drow");
  check("5. only the newest day is unfolded", (await ipad.$$(".recday")).length === 9 && (await ipad.rows()).length === 3, (await ipad.rows()).length);
  await ipad.shot("5-days");
  await ipad.click(".recday >> nth=8 >> summary");
  await ipad.waitForFunction(() => document.querySelectorAll("#recList .drow").length === 6);
  const old = mine[26].id, bytes = await ipad.evaluate(async (id) => (await Runs.audio(id)).size, old);
  check("5. an older one comes from the server", bytes === 3026 && loads().length === 1, [bytes, loads()]);
  await ipad.context().setOffline(true);
  await ipad.act("play", old);
  await ipad.waitForFunction(() => /Go online to listen/.test($("#recWhat").textContent), null, { timeout: 5000 }).catch(() => {});
  check("5. and offline the page says so", /This one is on the server only\. Go online/.test(await ipad.textContent("#recWhat")), await ipad.textContent("#recWhat"));
  await ipad.context().setOffline(false);

  await ipad.selectOption("#recPick", "d:x");
  const tags = await ipad.evaluate(() => { const m = Runs.marks(Runs.list().filter((x) => x.meta.ex === "x")); return [...m].map(([id, t]) => [Runs.list().filter((x) => x.meta.ex === "x").findIndex((x) => x.id === id), t.join()]).sort((a, b) => a[0] - b[0]); });
  const xs = mine.filter((x) => x.meta.ex === "x"), best = Math.max(...xs.map((x) => x.meta.score));
  check("6. first, best and latest of a drill", tags.length === 3 && tags[0].join() === "0,latest" && tags[2].join() === "17,first" && xs[tags[1][0]].meta.score === best, tags);
  check("6. one drill's recordings", (await ipad.rows()).length === 2 && (await ipad.rows()).every((r) => r.startsWith("Drill X")) && /latest/.test((await ipad.rows())[0]), await ipad.rows());
  await ipad.selectOption("#recPick", "all");
  await ipad.act("keep", mine[1].id);
  await ipad.click('.recday >> nth=0 >> [data-act="day"]');
  await ipad.waitForFunction(() => document.querySelectorAll(".recday:first-of-type .drow").length === 1);
  check("6. a day deleted, and what is preserved stays", /Delete 2 recordings from .* The 1 preserved one stays too\./.test(ipad.asked), ipad.asked);
  await ipad.sync();
  check("6. on the server too", audioFiles("runs").length === 25 && audioFiles("runs").includes(String(mine[1].id)), audioFiles("runs").length);
  await ipad.selectOption("#recPick", "kept");
  check("6. the preserved ones", (await ipad.rows()).length === 1 && /preserved/.test((await ipad.rows())[0]), await ipad.rows());
  await ipad.selectOption("#recPick", "all");

  const phone = await device("me"); // it knows them all, and has no audio
  await phone.sync();
  const later = (page) => page.evaluate((ms) => { const R = window.__Date || (window.__Date = Date); window.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + ms); } static now() { return R.now() + ms; } }; }, world.later);
  world.later = 24.5 * DAY;
  await later(ipad); await ipad.sync();
  // Seed days are 0–8 ago: with 24.5 more, those of 6, 7 and 8 days ago are over
  check("7. 24 days later: the oldest are gone, here and for the server", (await ipad.runs()).length === 25 - 9 && (await store.list({ iss: "x", sub: "x" })).files.length === 0, (await ipad.runs()).length);
  world.later = 31 * DAY;
  await later(ipad); await later(phone); await ipad.sync(); await phone.sync(); await store.purge();
  const kept = String(mine[1].id);
  check("7. 31 days later: only the preserved one, everywhere", [await ipad.runs(), await phone.runs()].every((l) => l.map((x) => x.id).join() === kept) && audioFiles("runs").join() === kept, [await ipad.runs(), await phone.runs(), audioFiles("runs")]);
  check("7. and it still plays", (await phone.hash(+kept)) === (await ipad.hash(+kept)));
  await ipad.tab("piece"); await ipad.tab("recordings"); await ipad.waitForSelector(".recday summary");
  if (!(await ipad.$("#recList .drow"))) await ipad.click(".recday summary");
  await ipad.act("keep");
  await ipad.waitForFunction(() => !Runs.list().length);
  await ipad.sync(); await phone.sync();
  check("7. no longer preserved: it says it goes now, and goes", /more than 30 days old\. If you stop preserving it, it's deleted now/.test(ipad.asked) && !(await phone.runs()).length && (await store.purge()) === 1 && !audioFiles("runs").length, [ipad.asked, await phone.runs(), audioFiles("runs")]);
}

async function part3() {
  const tablet = await device("third");
  await seed(tablet, 3); await tablet.sync();
  const other = await device("someone-else");
  await other.sync(); await other.tab("recordings");
  check("8. someone else sees nothing", !(await other.runs()).length && !(await other.rows()).length);
  await other.context().close();
  for (const f of fs.readdirSync(DIR)) if (f !== ".tmp") fs.rmSync(path.join(DIR, f), { recursive: true });
  await tablet.sync();
  check("8. an emptied server gets them back", audioFiles("runs").length === 3 && (await tablet.runs()).length === 3, audioFiles("runs"));
  await tablet.evaluate((access) => { Sync.signOut(); localStorage.setItem("fingerboard-coach.auth", JSON.stringify({ access, refresh: "fourth", exp: Date.now() / 1000 + 9999 })); }, await idp.token({ sub: "fourth", aud: "violin" }));
  await tablet.sync(); await tablet.tab("recordings"); await tablet.sync();
  check("8. someone else in the same browser sees nothing either, and sends nothing", !(await tablet.runs()).length && audioFiles("runs").length === 3, [await tablet.runs(), audioFiles("runs")]);

  store.maxPerson = 7000;
  await seed(tablet, 3); await tablet.sync(); await tablet.tab("piece"); await tablet.tab("recordings"); await tablet.waitForFunction(() => Mirror.state() === "full");
  check("9. a full server: what is only here", /Your space on the server is full, so 1 of them is on this device only/.test(await tablet.note()) && (await tablet.rows()).some((r) => /not on the server yet/.test(r)), await tablet.note());
  await tablet.shot("9-full");
  await tablet.evaluate(() => { delete window.MediaRecorder; });
  await tablet.play();
  check("9. a browser that can't record: scored as before", !(await tablet.$("#runRec")) && /%/.test(await tablet.innerText("#resultsBox .score")) && (await tablet.runs()).length === 3);
}

async function part4() {
  const ipad = await device("fifth");
  await ipad.evaluate(() => { const f = recordMic; recordMic = () => { window.__heard = !!window.__was && !window.__was.paused; return f(); }; });
  const click = (s) => () => ipad.click(s), press = (k) => () => ipad.keyboard.press(k);
  for (const [way, go, runs] of [["Again", click("#rAgain"), true], ["Space", press("Space"), true], ["Close", click("#rClose")], ["Escape", press("Escape")], ["choosing a drill", () => ipad.evaluate(() => selectEx(DB.selected))]]) {
    if (await ipad.isVisible("#results")) await ipad.waitForFunction(() => !run); else await ipad.play();
    await ipad.waitForSelector("#runRec audio");
    await ipad.evaluate(() => { window.__was = $("#runRec audio"); __was.loop = true; __was.play(); });
    check(`10. ${way}: it was playing`, await playing(ipad, "#runRec audio"));
    await go();
    await ipad.waitForTimeout(300);
    const got = await ipad.evaluate(() => ({ stopped: __was.paused, results: !$("#results").hidden, run: !!run, heard: window.__heard }));
    check(`10. ${way}: it stops${runs ? ", before the next run listens" : ""}`, got.stopped && !got.results && got.run === !!runs && (!runs || !got.heard), got);
    await ipad.evaluate(() => __was.pause());
    if (runs) await ipad.waitForFunction(() => !run && !$("#results").hidden, null, { timeout: 20000 });
  }
}

try {
  for (const [n, f] of [["1", part1], ["2", part2], ["3", part3], ["4", part4]]) if (!PART || PART === n) await f();
} finally { await close(); }
console.log(failed() ? `${failed()} failed` : "all passed");
process.exit(failed() ? 1 : 0);
