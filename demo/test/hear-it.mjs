// Run: node demo/test/hear-it.mjs [--url <app base URL>] [--shots <dir>]
// A rhythm drill before it's played, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. The staff shows the written rhythm; a drill without one shows noteheads only, as before.
//  2. Hear it sounds with the microphone off, and leaves it off.
//  3. With the microphone already on, playing the first note after Hear it starts nothing; Start does.
//  4. Start in the middle of Hear it stops the playing and starts the run.
//  5. Hands-free start is back for the next drill, and for this one once it has been started.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-hear-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// Made-up drills on the A string: a rhythm with 16ths, a dotted pair and a rest, and one without a rhythm
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3 };
const note = (n, beats) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), ...(beats ? { beats } : {}) });
const DRILLS = { drills: [
  { title: "Made-up rhythm", key: "D major", bpm: 160, notes: [note("A4", 0.25), note("B4", 0.25), note("C#5", 0.25), note("D5", 0.25), note("C#5", 0.75), note("B4", 0.25), { rest: 1 }, note("A4", 1)] },
  { title: "Made-up plain", key: "D major", notes: ["A4", "B4", "C#5", "D5"].map((n) => note(n)) },
] };
const wav = path.join(tmp, "a.wav");
writeWav(wav, renderGlides([{ midi: 69, cents: 0, sec: 1.4 }], { leadIn: 0.1, tail: 0.1 }));

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
  const violin = await mic.attachLive(ctx);
  // Listen to what reaches the speakers, in whichever audio context it's played
  await ctx.addInitScript(() => {
    const connect = AudioNode.prototype.connect, taps = new Map();
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) {
        if (!taps.has(this.context)) taps.set(this.context, new AnalyserNode(this.context));
        connect.call(this, taps.get(this.context));
      }
      return connect.call(this, to, ...rest);
    };
    window.__loud = () => Math.max(0, ...[...taps.values()].map((a) => { const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); return Math.max(...b.map(Math.abs)); }));
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate((t) => importDrills(t), JSON.stringify(DRILLS));
  const open = (title) => page.evaluate((t) => practiceDrill(DrillIO.toExercise(DB.custom.find((d) => d.title === t)).id), title);
  const state = () => page.evaluate(() => ({ mic: $("#micState").textContent, stream: !!micStream, hearing: !!hearing, run: !!run, button: $("#hearBtn").textContent }));
  const heardOut = () => page.waitForFunction(() => !hearing, null, { timeout: 15000 });
  const playA = async () => { await violin.play(page, wav); await page.waitForTimeout(1700); };

  await open("Made-up plain");
  const drawn = () => page.evaluate(() => ({ heads: document.querySelectorAll("#staff .sn").length, stems: document.querySelectorAll("#staff .st").length, beams: document.querySelectorAll("#staff .bm").length }));
  check("1. no written rhythm: noteheads only", JSON.stringify(await drawn()) === JSON.stringify({ heads: 4, stems: 0, beams: 0 }), await drawn());
  await open("Made-up rhythm");
  check("1. a rhythm drill has stems and beams", JSON.stringify(await drawn()) === JSON.stringify({ heads: 7, stems: 7, beams: 6 }), await drawn());
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-notation.png") });

  await page.click("#hearBtn");
  let loud = 0;
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(200); loud = Math.max(loud, await page.evaluate(() => window.__loud())); }
  let s = await state();
  check("2. Hear it sounds", s.hearing && loud > 0.05, { ...s, loud });
  check("2. the microphone stays off", s.mic === "Mic off" && !s.stream && (await violin.state(page)).opens === 0, s);
  await heardOut(); s = await state();
  check("2. and is still off when it ends", s.mic === "Mic off" && !s.stream && !s.run && /Hear it/.test(s.button), s);

  await page.click("#startBtn");
  await page.waitForFunction(() => !!run);
  await page.click("#stopBtn");
  await page.click("#hearBtn"); await heardOut();
  await page.waitForTimeout(600);
  check("3. the microphone was on already", (await state()).stream);
  await playA(); s = await state();
  check("3. trying the first note starts nothing", !s.run, s);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "2-after-hear-it.png") });

  await page.click("#hearBtn"); await page.waitForFunction(() => !!hearing);
  await page.click('.tabs button[data-tab="piece"]');
  check("4. leaving the tab stops it", await page.evaluate(() => !hearing && !metro));
  await page.click('.tabs button[data-tab="practice"]');
  await page.click("#hearBtn"); await page.waitForTimeout(300);
  await page.click("#startBtn"); await page.waitForTimeout(200); s = await state();
  check("4. Start in the middle of it: the run starts, the playing stops", s.run && !s.hearing, s);

  await page.click("#stopBtn"); await page.waitForTimeout(600);
  await playA();
  check("5. started since: hands-free start works again", (await state()).run);
  await page.click("#stopBtn");
  await page.click("#hearBtn"); await heardOut();
  await open("Made-up plain"); await page.waitForTimeout(600);
  await playA();
  check("5. and it works for another drill", (await state()).run);
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
