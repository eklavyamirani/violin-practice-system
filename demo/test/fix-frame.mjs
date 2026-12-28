// Run: node demo/test/fix-frame.mjs [--url <app base URL>] [--shots <dir>]
// Fix my hand frame, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. The Watch line shows under a rhythm drill too, and offers the hand frame.
//  2. A try is the four fingers in the order the panel shows. A half step that's too wide is a miss, and the panel says
//     which finger to move and where to; the same order comes again.
//  3. The four notes evenly 18¢ flat count: it's the gaps that are judged. A clean try changes the order.
//  4. A finger out of order starts the try over without a miss.
//  5. After two sets the panel compares the first try with the last, and the log has every finger of every try.
//  6. A run with that same gap names it in its coach's notes, and the button there opens the fix.
//  7. Fix this note leads on to the hand frame when it's done.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-frame-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// Made-up drills on the A string in D major: fingers 1–4 are B C♯ D E, with the half step between 2 and 3
const A = { A4: 0, B4: 1, "C#5": 2, D5: 3, E5: 4 }, MIDI = { 1: 71, 2: 73, 3: 74, 4: 76 };
const note = (n, beats) => ({ note: n, string: "A", finger: A[n], ...(A[n] ? { position: 1 } : {}), ...(beats ? { beats } : {}) });
const TUNE = ["B4", "C#5", "D5", "C#5", "E5", "D5", "B4", "D5"];
const DRILLS = { drills: [{ title: "Made-up frame rhythm", key: "D major", bpm: 80, notes: TUNE.map((n) => note(n, 0.5)) }, { title: "Made-up frame plain", key: "D major", notes: TUNE.map((n) => note(n)) }] };

let srv = null, files = 0;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
async function openApp(size = { width: 1180, height: 1000 }) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2 });
  const violin = await mic.attachLive(ctx), page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate((t) => {
    importDrills(t);
    const d = DrillIO.toExercise(DB.custom.find((x) => x.title === "Made-up frame rhythm")).notes.find((n) => n.finger === "3");
    DB.notes[d.key] = { n: 10, wrong: 0, recent: [28, 31, 25, 33, 30, 27, 35, 29, 31, 30] }; // the 3rd finger has been landing 30¢ sharp
    DB.settings.handsFree = false; DB.settings.tier = 1; DB.settings.mode = "flow";
  }, JSON.stringify(DRILLS));
  const open = (title) => page.evaluate((t) => { practiceDrill(DrillIO.toExercise(DB.custom.find((d) => d.title === t)).id); }, title);
  // Plays notes one after the other, then a stop, and waits until they're over
  const play = async (notes, { sec = 0.5, rest = 0.5 } = {}) => {
    const file = path.join(tmp, `${++files}.wav`), list = notes.map(([midi, cents = 0, s = sec]) => ({ midi, cents, sec: s }));
    writeWav(file, renderGlides(list, { leadIn: 0.05, tail: 0.1 }));
    await violin.play(page, file);
    await page.waitForTimeout((list.reduce((t, n) => t + n.sec + 0.08, 0.15) + rest) * 1000);
  };
  const order = () => page.evaluate(() => fix.steps.map((x) => +x.finger));
  const tryIt = async (off) => play((await order()).map((f) => [MIDI[f], off[f - 1]]));
  return { ctx, page, play, open, order, tryIt };
}
const text = (page) => page.locator("#fixPanel").innerText();

try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const frame = async () => {
    const { ctx, page, open, order, play, tryIt } = await openApp();
    await open("Made-up frame rhythm");
    const watch = await page.locator("#watchOut").innerText();
    check("1. the Watch line is there under a rhythm drill, with the hand frame", /Watch D5/.test(watch) && /Fix my hand frame/.test(watch), watch);
    await page.click("#watchOut [data-frame]");
    await page.waitForFunction(() => fix && ctx && ctx.state === "running");
    await page.waitForTimeout(400);
    const o1 = await order(), shown = await page.evaluate(() => [...document.querySelectorAll("#fixPanel .yrow")][0].innerText.replace(/\s+/g, ""));
    check("2. the panel shows the four fingers in the order to play", shown === o1.join("") && o1.join("") !== "1234", { o1, shown });
    await tryIt([0, 2, 33, 10]);
    let t = await text(page), s = await page.evaluate(() => ({ reps: fix.reps, order: fix.steps.map((x) => +x.finger), count: fix.count }));
    check("2. a wide half step is a miss", s.reps.length === 1 && !s.reps[0].ok && Math.abs(s.reps[0].f[2] - 33) <= 5, s.reps);
    check("2. it says which finger to move, and where to", /Put finger 3 closer to 2/.test(t) && /2–3\s*(2|3)\d¢ too wide/.test(t), t);
    const under = await page.evaluate(() => [...document.querySelectorAll("#fixPanel .yrow")][1].innerText.trim().split(/\s+/));
    check("2. what each finger did stays under its note", under.length === 4 && Math.abs(parseInt(under[o1.indexOf(3)]) - 33) <= 5, under);
    check("2. the same order again", s.order.join() === o1.join(), s);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-wide.png") });
    await tryIt([-18, -16, -14, -18]);
    s = await page.evaluate(() => ({ reps: fix.reps, order: fix.steps.map((x) => +x.finger), count: fix.count }));
    check("3. gaps right, everything 18¢ flat: clean", s.count === 1 && s.reps[1].ok, s.reps);
    check("3. a new order", s.order.join() !== o1.join() && [...s.order].sort().join() === "1,2,3,4", s.order);
    const o2 = s.order, slip = [1, 2, 3, 4].find((f) => f !== o2[0] && f !== o2[1]);
    await play([[MIDI[o2[0]]], [MIDI[slip]]]);
    s = await page.evaluate(() => ({ reps: fix.reps.length, count: fix.count, step: fix.step }));
    check("4. a finger out of order: from the start, no miss", s.reps === 2 && s.count === 1 && s.step === 0 && /doesn't count as a miss/.test(await text(page)), s);
    for (let k = 0; k < 2; k++) await tryIt([0, 2, 5, 3]);
    check("5. three clean: a break", (await page.evaluate(() => fix.phase)) === "break");
    await page.evaluate(() => { fix.breakUntil = performance.now() + 100; }); // the wait itself is checked in test/fix.test.js
    await page.waitForFunction(() => fix.phase === "play");
    for (let k = 0; k < 3; k++) await tryIt([0, 2, 6, 3]);
    t = await text(page);
    check("5. done: the first try against the last", /Done for now: 6 clean, 1 miss/.test(t) && /Fingers 2–3: (2|3)\d¢ too wide on the first try, \d¢ too wide on the last/.test(t), t);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "2-done.png") });
    const log = await page.evaluate(() => ({ f: DB.fixes[0], n: DB.fixes.length, recent: Object.values(DB.notes).map((x) => x.recent.length).join() }));
    check("5. logged once, with every finger, and not in the note history", log.n === 1 && log.f.kind === "frame" && log.f.done && log.f.reps.length === 7 && log.f.reps.every((r) => r.f.length === 4) && log.recent === "10", log);
    await ctx.close();
  };
  const fromRun = async () => {
    const { ctx, page, open, play } = await openApp({ width: 390, height: 844 });
    await open("Made-up frame plain");
    await page.evaluate(async () => { await startAudio(); startRun(); });
    await page.waitForTimeout(300);
    const CENTS = { 0: 0, 1: 0, 2: 2, 3: 34, 4: 6 };
    await play(TUNE.map((n) => [n === "A4" ? 69 : MIDI[A[n]], CENTS[A[n]]]));
    await page.waitForFunction(() => !$("#results").hidden, null, { timeout: 8000 });
    const tip = await page.locator("#resultsBox .tips").innerText();
    check("6. the run's notes name the gap", /Fingers 2 and 3 on the A string sit 3\d¢ too wide \(C♯–D, a half step/.test(tip), tip);
    await page.click("#resultsBox [data-frame]");
    await page.waitForFunction(() => fix && fix.kind === "frame");
    check("6. its button opens the fix on that finger", await page.evaluate(() => $("#results").hidden && fix.target.finger === "3" && !run));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "3-phone.png"), fullPage: true });
    check("6. nothing sticks out on a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.keyboard.press("Escape");
    await page.evaluate(() => { DB.settings.fixSet = 1; });
    await page.click("#fixNoteBtn"); await page.waitForTimeout(400);
    await play([[74, 1, 0.7]]);
    await page.evaluate(() => { fix.breakUntil = performance.now() + 50; });
    await page.waitForFunction(() => fix.phase === "play");
    await play([[74, 1, 0.7]]);
    check("7. Fix this note, done: on to the hand frame", /Now the whole hand frame/.test(await text(page)), await text(page));
    await page.click("#fixPanel [data-frame]");
    await page.waitForFunction(() => fix && fix.kind === "frame" && fix.phase === "play");
    check("7. for the same note", await page.evaluate(() => fix.target.finger === "3" && fix.avg > 20));
    await ctx.close();
  };
  await Promise.all([frame(), fromRun()]);
} finally {
  await browser.close(); if (srv) await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} problem(s)` : "\nall passed");
process.exit(bad ? 1 : 0);
