// Run: node demo/test/yours.mjs [--url <app base URL>] [--shots <dir>]
// A rhythm run next to the page, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. The results write what was played under each note: how far off in pitch and in time, and a long note cut short.
//  2. The run was recorded, and its recording is lined up with the written rhythm.
//  3. Your run, As written and Both together play and stop; tapping a note plays it and says what was off.
//  4. Playing it back never starts a scored run, and hands-free start is back after Again.
//  5. The recording is not in the saved progress, and a stopped run leaves none.
//  6. A browser that can't record still scores the run and plays the written rhythm.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-yours-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// A made-up rhythm on the A string at 100 BPM (0.6 s a beat). played: how far off each note is, in cents and in ms.
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3 }, MIDI = { A4: 69, B4: 71, "C#5": 73, D5: 74 }, BPM = 100, BEAT = 60 / BPM;
const WRITTEN = [["A4", 1], ["B4", 0.5], ["C#5", 0.5], ["D5", 2], ["C#5", 1], ["B4", 0.5], ["A4", 0.5], ["B4", 2]];
const PLAYED = [[0, 0], [0, 0], [32, 0], [0, -130], [0, 0], [0, 110], [0, 0], [-4, 0]], SHORT = 7, GAP = 0.05; // the last note stops after 0.7 s of 1.2
const DRILL = { drills: [{ title: "Made-up yours", key: "D major", bpm: BPM, notes: WRITTEN.map(([n, beats]) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), beats })) }] };
const LEAD = 0.5, starts = [];
WRITTEN.reduce((t, [, beats], i) => { starts.push(t * BEAT + PLAYED[i][1] / 1000); return t + beats; }, 0);
const passage = WRITTEN.map(([n], i) => ({ midi: MIDI[n], cents: PLAYED[i][0], sec: i === SHORT ? 0.7 : starts[i + 1] - starts[i] - GAP }));
const clip = path.join(tmp, "run.wav"), one = path.join(tmp, "a.wav");
writeWav(clip, renderGlides(passage, { leadIn: LEAD, tail: 0.2, gap: GAP }));
writeWav(one, renderGlides([{ midi: 69, cents: 0, sec: 1.4 }], { leadIn: 0.1, tail: 0.1 }));

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
async function openApp({ worklet = true, width = 1180, height = 820 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const violin = await mic.attachLive(ctx);
  await ctx.addInitScript((worklet) => {
    if (!worklet) delete window.AudioWorkletNode;
    const connect = AudioNode.prototype.connect, taps = new Map(); // what reaches the speakers
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) {
        if (!taps.has(this.context)) taps.set(this.context, new AnalyserNode(this.context));
        connect.call(this, taps.get(this.context));
      }
      return connect.call(this, to, ...rest);
    };
    window.__loud = () => Math.max(0, ...[...taps.values()].map((a) => { const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); return Math.max(...b.map(Math.abs)); }));
  }, worklet);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate((t) => { importDrills(t); DB.settings.tier = 2; practiceDrill(DrillIO.toExercise(DB.custom[0]).id); }, JSON.stringify(DRILL));
  return { ctx, page, violin };
}
// Start, and play the clip so its first note sounds exactly on the first downbeat as this machine hears it
async function playRun(page) {
  await page.evaluate(async (b64) => {
    await startAudio();
    const M = window.__demoLiveMic;
    window.__clip ||= await M.ac.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
  }, fs.readFileSync(clip).toString("base64"));
  await page.click("#startBtn");
  await page.waitForFunction(() => !!run);
  await page.evaluate((lead) => {
    const M = window.__demoLiveMic, src = M.ac.createBufferSource(), T = run.tempo;
    src.buffer = window.__clip;
    M.outs.forEach((d) => src.connect(d));
    src.start(M.ac.currentTime + (T.t0 + T.lat - 40 - performance.now()) / 1000 - lead); // 40: this app's estimate of its own hearing
  }, LEAD);
  await page.waitForFunction(() => !$("#results").hidden, null, { timeout: 20000 });
}

try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const { ctx, page, violin } = await openApp();
  await page.evaluate(() => { const show = showResults; window.showResults = showResults = (o) => { window.__r = o.r; show(o); }; });
  await playRun(page);

  const rows = await page.evaluate(() => [...document.querySelectorAll("#yoursBody .yrow")].map((r) => [...r.children].map((c) => ({ text: c.textContent, cls: c.className }))));
  const [names, pitch, time, held] = rows, num = (c) => +c.text.replace(/[↑→]/, "").replace(/[↓←]/, "-");
  check("1. a name, a pitch and a time under each note", rows.length === 4 && [names, pitch, time].every((r) => r.length === WRITTEN.length), rows.map((r) => r.length));
  check("1. the sharp note is marked, and only that one", pitch.map((c, i) => (c.cls === "ok" ? "" : i)).join("") === "2" && Math.abs(num(pitch[2]) - 32) <= 6, pitch);
  const off = time.map((c, i) => num(c) - PLAYED[i][1]);
  check("1. times are what was played, within 45 ms", off.every((d) => Math.abs(d) <= 45), { off, time });
  check("1. the early and the late note are the ones marked", time.map((c, i) => (c.cls === "ok" ? "" : i)).join("") === "35", time);
  check("1. the long note cut short says how long it was held", held && held.length === 1 && Math.abs(parseInt(held[0].text) - 58) <= 8, held);

  // Where each note starts in the recording: loudness in 5 ms steps rising out of the gap before it
  const rec = await page.evaluate(() => {
    const { buf, zero, gain } = window.__r.rhythm.take, x = buf.getChannelData(0), n = Math.round(buf.sampleRate * 0.005), env = [];
    for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += x[j] * x[j]; env.push(Math.sqrt(s / n)); }
    const top = Math.max(...env), on = [];
    env.forEach((v, i) => { if (v > top * 0.3 && env.slice(Math.max(0, i - 6), i).some((u) => u < top * 0.12) && (!on.length || i - on[on.length - 1] > 30)) on.push(i); });
    return { on: on.map((i) => i * 0.005 - zero), heard: window.__r.results.map((r) => r.onBeat), seconds: buf.duration, zero, gain };
  });
  const lag = rec.on.map((s, i) => Math.round((s - starts[i]) * 1000)), scored = rec.on.map((s, i) => Math.round((s - rec.heard[i] * BEAT) * 1000));
  check("2. every note is in the recording", rec.on.length === WRITTEN.length, rec);
  check("2. it's lined up with the written rhythm, within 40 ms", lag.length > 0 && lag.every((d) => Math.abs(d) <= 40), { lag });
  check("2. and with the times shown, within 40 ms", scored.length > 0 && scored.every((d) => Math.abs(d) <= 40), { scored });
  if (args.includes("--print")) console.log({ off, lag, scored, gain: rec.gain });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-yours.png") });

  const listen = async (ms) => { let loud = 0; const cur = new Set(); for (let t = 0; t < ms; t += 100) { await page.waitForTimeout(100); const s = await page.evaluate(() => [window.__loud(), document.querySelector("#yoursBody .sn.cur")?.dataset.i]); loud = Math.max(loud, s[0]); if (s[1]) cur.add(+s[1]); } return { loud, cur: cur.size }; };
  const button = (k) => page.locator(`[data-yplay=${k}]`), label = (k) => button(k).textContent();
  for (const k of ["yours", "written", "both"]) {
    await button(k).click();
    const s = await listen(2200);
    check(`3. ${k}: sounds, and follows the notes`, s.loud > 0.08 && s.cur >= 3 && /■/.test(await label(k)), { ...s, label: await label(k) });
    if (k === "both") {
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "2-playing.png") });
      await button(k).click();
      check("3. the same button stops it", (await page.evaluate(() => !replay && !metro)) && /▶/.test(await label(k)));
    } else {
      await page.waitForFunction(() => !replay, null, { timeout: 10000 });
      check(`3. ${k}: stops at the end`, /▶/.test(await label(k)) && (await page.evaluate(() => !metro)));
    }
  }
  await page.locator('#yoursBody button[data-i="2"]').click();
  const s = await listen(500), say = await page.locator("#yoursSay").textContent();
  check("3. tapping a note plays it and says what was off", s.loud > 0.05 && /^C♯5: \d+¢ sharp, /.test(say), { s, say });
  const box = await page.locator('#yoursBody .sn[data-i="3"]').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  check("3. so does tapping it on the staff", /^D5: .*early/.test(await page.locator("#yoursSay").textContent()), await page.locator("#yoursSay").textContent());

  await page.waitForFunction(() => !replay); await page.waitForTimeout(700);
  await violin.play(page, one); await page.waitForTimeout(1800);
  check("4. trying the first note after listening starts nothing", await page.evaluate(() => !run && !$("#results").hidden));
  await button("yours").click(); await page.waitForTimeout(300);
  await page.click("#rAgain"); await page.waitForTimeout(200);
  check("4. Again stops the playing and starts a run", await page.evaluate(() => !!run && !replay && $("#results").hidden));
  await page.waitForTimeout(500);
  const taking = await page.evaluate(() => !!take && take.chunks.length > 0);
  await page.click("#stopBtn");
  check("5. a stopped run leaves no recording", taking && (await page.evaluate(() => !take)), { taking });
  await page.waitForTimeout(600); await violin.play(page, one); await page.waitForTimeout(1800);
  check("4. hands-free start is back", await page.evaluate(() => !!run));
  const saved = await page.evaluate(async () => ({ keys: Object.keys(localStorage), kb: Math.round(JSON.stringify(DB).length / 1024), has: /"take"|"buf"|"chunks"/.test(JSON.stringify(DB)), dbs: (await indexedDB.databases()).map((d) => d.name) }));
  check("5. nor is a finished run's in the saved progress", !saved.has && saved.kb < 100, saved);
  await ctx.close();

  const phone = await openApp({ width: 390, height: 844 }), old = await openApp({ worklet: false });
  await Promise.all([playRun(phone.page), playRun(old.page)]);
  if (SHOTS) await phone.page.screenshot({ path: path.join(SHOTS, "3-phone.png") });
  check("1. nothing sticks out on a phone", await phone.page.evaluate(() => $("#resultsBox").scrollWidth <= $("#resultsBox").clientWidth + 1));
  await phone.ctx.close();

  const o = await old.page.evaluate(() => ({ cols: document.querySelectorAll("#yoursBody button").length, plays: [...document.querySelectorAll("[data-yplay]")].map((b) => b.dataset.yplay).join() }));
  check("6. no recorder: scored, and the written rhythm plays", o.cols === WRITTEN.length && o.plays === "written", o);
  await old.ctx.close();
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
