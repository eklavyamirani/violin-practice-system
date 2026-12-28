// Run: node demo/test/six-eight.mjs [--url <app base URL>] [--shots <dir>]
// A 6/8 rhythm drill with slurs, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. The staff shows 6 over 8, dotted 8ths, and an arc over each bow; the count goes to 6 and the tempo is in 8ths (♪).
//  2. Only two kinds of clicks to pick, 16ths and 8ths, and Hear it clicks on 16ths.
//  3. Played slurred, with no gap at all inside a bow: every note is heard, in time, and the results show the same music.
//  4. The third run in a row with the click takes the 16ths away, and the next run clicks on 8ths.
//  5. A drill in quarters afterwards has its three kinds of clicks back, and the app's own scale rhythms still run.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-six-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// Two made-up bars on the A string at ♪=60. 1: in the same bow as the next note
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3 }, MIDI = { A4: 69, B4: 71, "C#5": 73, D5: 74 }, BPM = 60, LEAD = 0.5;
const WRITTEN = [["D5", 1.5, 1], ["B4", 0.5, 1], ["C#5", 1], ["A4", 2, 1], ["B4", 1], ["C#5", 1, 1], ["A4", 1, 1], ["B4", 1], ["D5", 3]];
const note = ([n, beats, slur]) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), beats, ...(slur ? { slur: true } : {}) });
const DRILLS = { drills: [
  { title: "Made-up 6/8", key: "D major", bpm: BPM, beatsPerBar: 6, beatUnit: 8, notes: WRITTEN.map(note) },
  { title: "Made-up 4/4", key: "D major", bpm: BPM, notes: [["A4", 1], ["B4", 1], ["C#5", 2]].map(note) },
] };
const wav = path.join(tmp, "a.wav");
writeWav(wav, renderGlides(WRITTEN.map(([n, b]) => ({ midi: MIDI[n], cents: 0, sec: (b * 60) / BPM })), { leadIn: LEAD, tail: 0.3, gap: 0 }));
const CLIP = fs.readFileSync(wav).toString("base64");

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 1000 }, deviceScaleFactor: 2 });
  await mic.attachLive(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate((t) => {
    importDrills(t); DB.settings.handsFree = false;
    const c = click; window.__clicks = []; window.click = click = (at, level, x) => { __clicks.push(level); c(at, level, x); };
    const s = showResults; window.showResults = showResults = (o) => { window.__r = o.r; s(o); };
  }, JSON.stringify(DRILLS));
  const open = (title) => page.evaluate((t) => practiceDrill(DrillIO.toExercise(DB.custom.find((d) => d.title === t)).id), title);
  const picks = () => page.evaluate(() => [...document.querySelectorAll("#clickSeg button")].filter((b) => b.offsetWidth).map((b) => b.textContent + (b.classList.contains("on") ? "*" : "")).join(" | "));

  await open("Made-up 6/8");
  const drawn = await page.evaluate(() => ({ head: document.querySelectorAll("#staffHead path").length, eight: $("#staffHead").innerHTML !== Staff.render(exById(DB.selected).notes, { sigAcc: staffSig(exById(DB.selected)), rhythm: { ...exById(DB.selected).rhythm, unit: 4 } }).head,
    arcs: document.querySelectorAll("#staff .slur").length, beams: document.querySelectorAll("#staffBody .bm").length, count: [...document.querySelectorAll(".rhythmChart text")].map((t) => t.textContent).filter((t) => /^[1-6&]$/.test(t)).slice(0, 12).join(" "), goal: goalText(exById(DB.selected)) }));
  check("1. clef, two sharps, 6 over 8; three bows; the 8ths beamed in threes", drawn.head === 5 && drawn.eight && drawn.arcs === 3 && drawn.beams === 3, drawn);
  check("1. six counts to a bar, and the tempo in 8ths", drawn.count === "1 & 2 & 3 & 4 & 5 & 6 &" && drawn.goal.startsWith("♪="), drawn);
  check("2. two kinds of clicks to pick", (await picks()) === "Click on 16ths* | 8ths", await picks());
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-notation.png") });
  await page.click("#hearBtn"); await page.waitForTimeout(1500);
  check("2. Hear it: 16ths, and it says ♪", /^201/.test(await page.evaluate(() => __clicks.join(""))) && /♪=60/.test(await page.locator("#msg").innerText().catch(() => page.locator("body").innerText())), await page.evaluate(() => __clicks.join("")));
  await page.click("#hearBtn");

  const r = await page.evaluate(async ({ clip, lead }) => {
    const id = recKey(DB.selected);
    DB.ex[id] = { best: 0, runs: 0, last: 0, bestScore: {}, rhythm: { clicks: 2, bpm: DB.settings.bpm, stay: 2 } };
    await startAudio();
    const M = window.__demoLiveMic, buf = await M.ac.decodeAudioData(Uint8Array.from(atob(clip), (c) => c.charCodeAt(0)).buffer);
    startRun();
    const stats = $("#runstats").innerText, src = M.ac.createBufferSource(), T = run.tempo;
    src.buffer = buf; M.outs.forEach((d) => src.connect(d));
    src.start(M.ac.currentTime + (T.t0 + T.lat - 40 - performance.now()) / 1000 - lead); // 40: this app's estimate of its own hearing
    while (run) await new Promise((r) => setTimeout(r, 100));
    const r = window.__r;
    return { stats, res: r.results.map((x) => ({ ok: x.ok, missed: !!x.missed, ms: Math.round(x.timing) })), on: r.rhythm.summary.onClick, tips: [...document.querySelectorAll("#resultsBox .tips li")].map((x) => x.innerText), arcs: document.querySelectorAll("#resultsBox .slur").length, lad: DB.ex[id].rhythm };
  }, { clip: CLIP, lead: LEAD });
  check("3. the run is in 8ths", /♪ = 60/.test(r.stats) && /Clicks on 16ths/.test(r.stats), r.stats);
  check("3. every slurred note is heard, in tune and in time", r.res.length === 9 && r.res.every((x) => x.ok) && r.on === 9, r.res);
  check("3. the results show the slurs too", r.arcs === 3, r.arcs);
  check("4. three runs with the click: next one on 8ths", r.lad.clicks === 1 && r.tips.some((t) => /clicks on(ly on)? the 8ths/.test(t)), { lad: r.lad, tips: r.tips });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "2-results.png") });
  await page.click("#rAgain"); await page.waitForTimeout(2400);
  check("4. and it does", await page.evaluate(() => /^211/.test(__clicks.slice(-(metro ? metro.next : 0)).join("")) && /8ths/.test($("#runstats").innerText)), await page.evaluate(() => [__clicks.join(""), $("#runstats").innerText]));
  await page.click("#stopBtn");
  await open("Made-up 4/4");
  check("5. back in quarters: three kinds of clicks", (await picks()) === "Click on 16ths* | 8ths | beats", await picks());
  await page.click('#viewSeg button[data-v="free"]');
  const scale = await page.evaluate(async () => {
    const e = EXERCISES.find((x) => !x.custom && x.rhythm); // a rhythm drill the app makes itself, from a scale
    practiceDrill(e.id); startRun();
    await new Promise((r) => setTimeout(r, 500));
    const out = { id: e.id, tol: run.tempo.tolMs, clicks: Rhythm.clickName(run.rhythm.clicks, run.rhythm.unit) };
    stopRun();
    return out;
  });
  check("5. and a scale's own rhythm drills have their timing window", scale.tol >= 30 && scale.tol <= 120 && !!scale.clicks, scale);
  await page.setViewportSize({ width: 390, height: 844 }); await open("Made-up 6/8");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "3-phone.png"), fullPage: true });
  check("nothing sticks out on a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
