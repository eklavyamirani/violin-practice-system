// Run: node demo/test/metronome.mjs [--url <app base URL>] [--shots <dir>]
// A rhythm drill and its click, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. A new drill at a slow tempo clicks on every 16th, and the count under the notes says so. Hear it does too.
//  2. A run that's even but 5% fast passes: the results say how fast, and time the notes against the player's own beat.
//  3. A run with the click, with the clicks themselves in the microphone: every note is still heard once, and the third
//     such run in a row takes every other click away.
//  4. One long note left early: the note after it is named, and the ones after that aren't marked.
//  5. Two runs in a row off the click bring clicks back.
//  6. Above ♩=60 there are no 16ths to pick, and a drill saved with them clicks on 8ths.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../runner/static-server.mjs";
import { writeWav, SAMPLE_RATE } from "../kit/audio/synth.mjs";
import { renderGlides } from "../kit/audio/glides.mjs";
import * as mic from "../runner/fake-mic.mjs";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = await import("playwright")); } catch { ({ chromium } = require("playwright")); }

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const BASE = opt("--url") ? opt("--url").replace(/\/$/, "") : null, SHOTS = opt("--shots");
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-metronome-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// Two made-up bars on the A string at 60 BPM (1 s a beat)
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3 }, MIDI = { A4: 69, B4: 71, "C#5": 73, D5: 74 }, BPM = 60, BEAT = 60 / BPM, LEAD = 0.5, GAP = 0.05;
const WRITTEN = [["A4", 1], ["B4", 0.5], ["C#5", 0.5], ["D5", 1.5], ["C#5", 0.5], ["B4", 1], ["C#5", 0.5], ["D5", 0.5], ["B4", 1], ["A4", 1]], AT = [];
const TOTAL = WRITTEN.reduce((t, [, b]) => { AT.push(t); return t + b; }, 0);
const DRILL = (bpm) => ({ drills: [{ title: "Made-up click", key: "D major", bpm, notes: WRITTEN.map(([n, beats]) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), beats })) }] });
// when(at): where on the click's beats a note written at `at` starts. clicks: per beat, mixed into what the microphone hears
function clip(name, when, clicks = 0) {
  const x = renderGlides(WRITTEN.map(([n, b], i) => ({ midi: MIDI[n], cents: 0, sec: (when(AT[i] + b, i + 1) - when(AT[i], i)) * BEAT - GAP })), { leadIn: LEAD, tail: 0.3, gap: GAP });
  for (let k = 0; clicks && k < TOTAL * clicks; k++) { // noise bursts, about as loud as a phone's speaker next to a violin
    const s = Math.round((LEAD + (k * BEAT) / clicks) * SAMPLE_RATE), n = Math.round(0.02 * SAMPLE_RATE);
    for (let i = 0; i < n && s + i < x.length; i++) x[s + i] += (k % clicks ? 0.03 : 0.06) * (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  }
  const f = path.join(tmp, `${name}.wav`);
  writeWav(f, x);
  return fs.readFileSync(f).toString("base64");
}
const CLIPS = {
  fast: clip("fast", (b) => b / 1.05),
  onIt: clip("onIt", (b) => b, 4),
  jump: clip("jump", (b, i) => (i >= 4 ? b - 0.35 : b)), // the dotted quarter is left a third of a beat early
};

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
async function openApp({ bpm = BPM, width = 1180, height = 1000 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  await mic.attachLive(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate((t) => {
    importDrills(t); DB.settings.handsFree = false; practiceDrill(DrillIO.toExercise(DB.custom[0]).id);
    const c = click; window.__clicks = []; window.click = click = (at, level, x) => { __clicks.push(level); c(at, level, x); };
    const s = showResults; window.showResults = showResults = (o) => { window.__r = o.r; s(o); };
  }, JSON.stringify(DRILL(bpm)));
  return { ctx, page };
}
// lad: where the drill's ladder stands before the run. Plays the clip so its first note is on the first downbeat as this machine hears it
async function playRun(page, clip, lad = {}) {
  return page.evaluate(async ({ clip, lead, lad }) => {
    const id = recKey(DB.selected), rec = (DB.ex[id] ||= { best: 0, runs: 0, last: 0, bestScore: {} });
    rec.rhythm = { clicks: 4, bpm: DB.settings.bpm, passes: 0, fails: 0, ...rec.rhythm, ...lad };
    DB.settings.clicks = rec.rhythm.clicks;
    await startAudio();
    const M = window.__demoLiveMic, buf = await M.ac.decodeAudioData(Uint8Array.from(atob(clip), (c) => c.charCodeAt(0)).buffer);
    __clicks.length = 0;
    startRun();
    const src = M.ac.createBufferSource(), T = run.tempo;
    src.buffer = buf; M.outs.forEach((d) => src.connect(d));
    src.start(M.ac.currentTime + (T.t0 + T.lat - 40 - performance.now()) / 1000 - lead); // 40: this app's estimate of its own hearing
    while (run) await new Promise((r) => setTimeout(r, 100));
    const r = window.__r, cells = [...document.querySelectorAll("#yoursBody .yrow")].map((x) => [...x.children].map((c) => c.className));
    return { clicked: __clicks.join(""), wrong: r.results.map((x, i) => (x.ok ? "" : i)).filter((x) => x !== ""), missed: r.results.filter((x) => x.missed).length, S: r.rhythm.summary, timing: r.results.map((x) => Math.round(x.timing)), click: r.results.map((x) => Math.round(x.clickMs)),
      head: document.querySelector("#resultsBox .mhead").innerText, tips: [...document.querySelectorAll("#resultsBox .tips li")].map((x) => x.innerText), stats: document.querySelector("#resultsBox .mstats").innerText, times: cells[2], lad: DB.ex[id].rhythm, set: DB.settings.clicks };
  }, { clip, lead: LEAD, lad });
}

try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const evenButFast = async () => {
    const { ctx, page } = await openApp();
    const lanes = await page.evaluate(() => ({ clicks: DB.settings.clicks, on: document.querySelector("#clickSeg .on").textContent, count: [...document.querySelectorAll(".rhythmChart text")].map((t) => t.textContent).filter((t) => /^[1-4e&a]$/.test(t)).slice(0, 8).join(" ") }));
    check("1. a new drill at ♩=60 starts with clicks on 16ths, and counts them", lanes.clicks === 4 && /16ths/.test(lanes.on) && lanes.count === "1 e & a 2 e & a", lanes);
    await page.click("#hearBtn"); await page.waitForTimeout(1500);
    check("1. Hear it clicks on 16ths too", /^2303/.test(await page.evaluate(() => __clicks.join(""))), await page.evaluate(() => __clicks.join("")));
    await page.click("#hearBtn");
    const r = await playRun(page, CLIPS.fast);
    check("1. so does the run: loud on 1, less on the beats, least on the 16ths", r.clicked.startsWith("2303130313031303230313"), r.clicked);
    check("2. even but 5% fast: every note counts", !r.wrong.length && r.S.pulse && Math.abs(r.S.pulse.pct - 5) <= 1 && r.S.onClick < 7, { w: r.wrong, S: r.S.pulse, on: r.S.onClick, t: r.timing, c: r.click });
    check("2. it says so, in words", r.tips.some((t) => /Even, but [456]% fast\. 10 of 10 notes kept one steady beat, at ♩=6[234] instead of 60/.test(t)) && /passed|earned/i.test(r.head), { tips: r.tips, head: r.head });
    check("2. the numbers under the notes are against that beat", r.times.every((c) => /ok/.test(c)) && /on your own beat/i.test(r.stats) && /not the click/.test(await page.locator("#resultsBox").innerText()), { times: r.times, stats: r.stats });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-even-fast.png") });
    if (SHOTS) { await page.locator("#resultsBox .tips").scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SHOTS, "2-tips.png") }); }
    await ctx.close();
  };
  const withIt = async () => {
    const { ctx, page } = await openApp();
    const r = await playRun(page, CLIPS.onIt, { stay: 2 });
    check("3. clicks in the microphone: every note is heard once, and in time", !r.wrong.length && r.missed === 0 && r.S.pulse === null && r.S.onClick === 10, { w: r.wrong, t: r.timing, p: r.S.pulse });
    check("3. the third run in a row with the click: next one on 8ths", r.lad.clicks === 2 && r.set === 2 && r.tips.some((t) => /3 runs in a row with the click\. Next run it clicks only on the 8ths/.test(t)), { lad: r.lad, tips: r.tips });
    await page.click("#rAgain"); await page.waitForTimeout(2100);
    check("3. and it does", await page.evaluate(() => /^2010/.test(__clicks.slice(-(metro ? metro.next : 0)).join("")) && /8ths/.test($("#runstats").innerText)), await page.evaluate(() => [__clicks.join(""), $("#runstats").innerText]));
    await ctx.close();
  };
  const leftEarly = async () => {
    const { ctx, page } = await openApp({ width: 390, height: 844 });
    const r = await playRun(page, CLIPS.jump, { clicks: 1, off: 1 });
    check("4. a long note left early: it and the note after it, nothing else", r.wrong.every((i) => i === 3 || i === 4) && r.wrong.includes(4), { w: r.wrong, t: r.timing, c: r.click, p: r.S.pulse });
    check("4. the spot is named", r.tips.some((t) => /^C♯5? \(bar 1, “4 &”\) came \d{3} ms early, and you carried on evenly from there/.test(t)), r.tips);
    check("5. a second run off the click: clicks on 8ths again", r.lad.clicks === 2 && r.lad.move === "more" && r.tips.some((t) => /Next run it clicks on the 8ths/.test(t)), { lad: r.lad, tips: r.tips });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "3-phone.png"), fullPage: true });
    check("4. nothing sticks out on a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await ctx.close();
  };
  const quick = async () => {
    const { ctx, page } = await openApp({ bpm: 80 });
    const s = await page.evaluate(() => { const b = [...document.querySelectorAll("#clickSeg button")], first = DB.settings.clicks; DB.settings.clicks = 4; syncSettingsUI(); return { first, off: b.filter((x) => x.disabled).map((x) => x.dataset.v).join(), on: b.filter((x) => x.classList.contains("on")).map((x) => x.dataset.v).join() }; });
    check("6. at ♩=80: 8ths, and no 16ths to pick", s.first === 2 && s.off === "4" && s.on === "2", s);
    await page.click("#hearBtn"); await page.waitForTimeout(1500);
    check("6. set to 16ths all the same, it clicks on 8ths", /^2010/.test(await page.evaluate(() => __clicks.join(""))));
    await ctx.close();
  };
  await Promise.all([evenButFast(), withIt(), leftEarly(), quick()]);
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
