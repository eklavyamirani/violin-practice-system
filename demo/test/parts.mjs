// Run: node demo/test/parts.mjs [--url <app base URL>] [--shots <dir>]
// Pickups, and several passages played as one part, end to end: headless Chromium, the real app, scripted violin-like
// audio as its microphone. All the music is made up.
//  1. A passage with a pickup: written as a short first bar, counted in on “4 &”, and heard there.
//  2. Several passages together: every place in the piece can be tapped, another metre can't; what's picked is on the staff.
//  3. A shared pickup is played once; the run is scored as one, passage by passage, and the weak one is offered on its own.
//  4. The part keeps its own record, survives a reload, and goes away with "Back to one passage".
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../runner/static-server.mjs";
import { writeWav } from "../kit/audio/synth.mjs";
import { renderGlides } from "../kit/audio/glides.mjs";
import * as mic from "../runner/fake-mic.mjs";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = await import("playwright")); } catch { ({ chromium } = require("playwright")); }

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BASE = opt("--url") ? opt("--url").replace(/\/$/, "") : null, SHOTS = opt("--shots");
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-parts-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// 4/4 at ♩=100. The first passage starts with an 8th before the bar line and ends with the second one's
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3 }, MIDI = { A4: 69, B4: 71, "C#5": 73, D5: 74 }, BPM = 100, LEAD = 0.5;
const note = ([n, beats]) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), beats });
const ONE = [["A4", 0.5], ["B4", 1], ["C#5", 1], ["D5", 1.5], ["B4", 0.5]], TWO = [["B4", 0.5], ["C#5", 2], ["A4", 2]], THREE = [["D5", 1], ["C#5", 1], ["B4", 2]];
const drill = (title, notes, x) => ({ title, key: "D major", bpm: BPM, notes: notes.map(note), ...x });
const PIECE = { title: "Made-up piece", key: "D major", passages: [
  { title: "Opening", bars: "1, 4", drills: [drill("Made-up · bar 1", ONE, { pickup: 0.5 })] },
  { title: "Answer", bars: "2", drills: [drill("Made-up · bar 2", TWO, { pickup: 0.5 })] },
  { title: "Down", bars: "3", drills: [drill("Made-up · bar 3", THREE)] },
  { title: "Waltz", bars: "5", drills: [drill("Made-up · bar 5", [["D5", 1], ["A4", 2]], { beatsPerBar: 3 })] } ] };
const clip = (name, notes) => { const f = path.join(tmp, name); writeWav(f, renderGlides(notes.map(([n, b, cents = 0]) => ({ midi: MIDI[n], cents, sec: (b * 60) / BPM - 0.04 })), { leadIn: LEAD, tail: 0.3, gap: 0.04 })); return fs.readFileSync(f).toString("base64"); };
const CLIP1 = clip("1.wav", ONE), JOINED = [...ONE.slice(0, 4), ...TWO.map(([n, b]) => [n, b, 45]), ...THREE], CLIP2 = clip("2.wav", JOINED); // the second passage 45¢ sharp

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 1000 }, deviceScaleFactor: 2 });
  await mic.attachLive(ctx);
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  const ready = async () => {
    await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
    await page.evaluate(() => {
      DB.settings.handsFree = false; DB.settings.tier = 1;
      const s = showResults; window.showResults = showResults = (o) => { window.__r = o.r; s(o); };
      const u = sustain; window.__tones = []; window.sustain = sustain = (c, f, at, dur, slur) => { __tones.push({ f, at: metro ? at - metro.startCtx : null }); return u(c, f, at, dur, slur); };
    });
  };
  const shot = async (name, o) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...o }); };
  // Plays a clip whose first note is the drill's, in time with the run
  const play = (b64) => page.evaluate(async ({ b64, lead }) => {
    await startAudio();
    const M = window.__demoLiveMic, buf = await M.ac.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
    startRun();
    const src = M.ac.createBufferSource(), T = run.tempo, msg = $("#msg").innerText, seen = [];
    src.buffer = buf; M.outs.forEach((d) => src.connect(d));
    src.start(M.ac.currentTime + (T.t0 + run.seq[0].at * T.beatMs + T.lat - 40 - performance.now()) / 1000 - lead); // 40: this app's estimate of its own hearing
    while (run) { const t = $("#bigNote").innerText; if (seen[seen.length - 1] !== t) seen.push(t); await new Promise((r) => setTimeout(r, 40)); }
    return { msg, seen, res: window.__r.results.map((x) => ({ n: x.item.label, ok: x.ok, missed: !!x.missed, ms: Math.round(x.timing) })) };
  }, { b64, lead: LEAD });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`); await ready();
  await page.evaluate((t) => { const r = Works.parseImport(t); if (r.errors.length) throw new Error(r.errors.join()); const { work } = Works.install(DB, r, 1000); DB.settings.view = "piece"; applyConfig(); openWork(work); }, JSON.stringify(PIECE));

  // 1. The pickup
  const one = await page.evaluate(() => ({ bars: document.querySelectorAll("#staffBody .bl").length, rests: document.querySelectorAll("#staffBody .rs").length, counts: [...document.querySelectorAll("#path .rhythmChart text")].map((t) => t.textContent).filter((t) => /^[1-4&ea]$/.test(t)).slice(0, 6).join(" "), at: exById(DB.selected).notes.map((n) => n.at).join() }));
  check("1. the pickup is a short first bar, without rests before it", one.bars === 3 && one.rests === 0 && one.at === "-0.5,0,1,2,3.5" && /^& (a )?1/.test(one.counts), one);
  await shot("1-pickup");
  await page.click("#hearBtn");
  const heard = await page.evaluate(() => { stopHearing(); return __tones.map((t) => +(t.at / 0.6).toFixed(2)); });
  check("1. Hear it plays it inside the count-in bar", heard.join() === "3.5,4,5,6,7.5", heard);
  const r1 = await play(CLIP1);
  check("1. it says when to come in, and the count makes room for it", /come in before it's over: A/.test(r1.msg) && /^(A4)?1234A4B4/.test(r1.seen.join("").replace(/\s/g, "")), r1.seen);
  check("1. played in time, every note counts", r1.res.length === 5 && r1.res.every((x) => x.ok), r1.res);
  await shot("2-results");
  await page.evaluate(() => { __tones.length = 0; });
  await page.click('[data-yplay="both"]');
  const back = await page.evaluate(() => { const t = __tones.map((x) => +(x.at / 0.6).toFixed(2)), zero = replay && window.__r.rhythm.take.zero; stopReplay(); return { t, zero }; });
  check("1. playing it back starts at the pickup, for yours and the written one", back.t.join() === "-0.5,0,1,2,3.5" && Math.abs(back.zero - 0.7) < 1e-6, back);
  await page.click("#rClose");

  // 2. Picking passages
  await page.click('#workCard [data-w="parts"]');
  const chips = () => page.evaluate(() => ({ chips: [...document.querySelectorAll("#workCard .places button")].map((b) => b.innerText.trim().replace(/\s+/g, " ") + (b.classList.contains("on") ? "*" : "") + (b.disabled ? "-" : "")).join(" "), go: document.querySelector('[data-w="playpart"]').innerText, off: document.querySelector('[data-w="playpart"]').disabled, card: $("#workCard").innerText, title: $("#exTitle").innerText, notes: exById(DB.selected).notes.length }));
  let c = await chips();
  check("2. every place in the piece, this passage picked; another metre can't join", c.chips === "1 ✓* 2 3 4 ✓" && c.off && /tap one more/.test(c.card) && /Only passages in 4\/4/.test(c.card), c);
  await page.click('.places [data-key="3"]'); await page.click('.places [data-key="2"]');
  c = await chips();
  check("2. in the piece's order, whatever the order of tapping", c.chips === "1 ✓* 2* 3* 4 ✓" && /Play bars 1–3/.test(c.go) && !c.off && /Bars 1–3/.test(c.title), c);
  check("2. the shared pickup is there once", c.notes === JOINED.length && await page.evaluate(() => exById(DB.selected).notes.map((n) => n.at).join()) === "-0.5,0,1,2,3.5,4,6,8,9,10", c.notes);
  await shot("3-picked");
  await page.click('.places [data-key="4"]');
  check("2. the opening again at bar 4, without its pickup: bar 3 is full", await page.evaluate(() => exById(DB.selected).notes.length) === JOINED.length + 4 && /bars 1–4/.test((await chips()).go));
  await page.click('.places [data-key="4"]');
  await page.setViewportSize({ width: 390, height: 844 }); await shot("4-picked-phone", { fullPage: true });
  check("2. nothing sticks out on a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({ width: 1180, height: 1000 });

  // 3. Playing them
  const r2 = await play(CLIP2);
  const got = await page.evaluate(() => ({ rows: [...document.querySelectorAll("#resultsBox .checks tr")].map((t) => t.innerText.replace(/\s+/g, " ")), next: $("#rPart") && $("#rPart").innerText, clean: Works.progress(DB.works[0], workRec).passages.map((p) => p.status).join(), rec: Object.keys(DB.ex).filter((k) => /bars-1-3/.test(k)), label: DB.log[0].label }));
  check("3. heard as one part, only the sharp passage off", r2.res.map((x) => +x.ok).join("") === "1111000111", r2.res);
  check("3. passage by passage", got.rows.join("|") === "1 · Opening 4/4 clean ✓|2 · Answer 0/3 clean ✗|3 · Down 3/3 clean ✓" && got.next === "Bar 2 on its own", got);
  check("3. its own record: the passages stay as they were", got.clean === "clean,new,new,new" && got.rec.length === 1 && /Bars 1–3/.test(got.label), got);
  await shot("5-part-results");
  await page.click("#rPart");
  check("3. the weak passage on its own", await page.evaluate(() => exById(DB.selected).name) === "Made-up · bar 2" && await page.locator('#workCard [data-w="play"]').count() === 2);

  // 4. Keeping and leaving it
  await page.click('#workCard [data-w="parts"]'); await page.click('.places [data-key="3"]');
  await page.reload(); await ready();
  c = await chips();
  check("4. still picked after a reload", c.chips === "1 ✓ 2* 3* 4 ✓" && /Bars 2–3/.test(c.title), c);
  await page.click('.places [data-key="2"]'); await page.click('.places [data-key="3"]');
  c = await chips();
  check("4. nothing picked: every passage to choose from again", c.chips === "1 ✓ 2 3 4 ✓ 5" && c.off, c);
  await page.click('.places [data-key="2"]');
  await page.click('[data-w="partdone"]');
  check("4. back to one passage", await page.evaluate(() => exById(DB.selected).name === "Made-up · bar 2" && !EXERCISES.some((e) => e.part) && !document.querySelector(".places")));
  await page.click('#workCard [data-w="parts"]'); await page.click('.places [data-key="3"]');
  await page.click('#viewSeg button[data-v="free"]');
  check("4. a part isn't listed among My drills", await page.evaluate(() => !/Bars 2–3/.test($("#exList").innerText)));
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
