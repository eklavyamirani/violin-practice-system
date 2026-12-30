// Run: node demo/test/recordings.mjs [--url <app base URL>] [--shots <dir>]
// Kept piece recordings, end to end: headless Chromium, the real app and MediaRecorder, scripted violin-like audio as its microphone.
//  1. Two performances of a piece are recorded, kept on the device, and still there after a reload, with the space they use.
//  2. A moment's or note's ▶ works on a kept performance after the reload.
//  3. Then and now plays the earlier one, then this one. Leaving the tab stops what plays, and it plays again after coming back.
//  4. The audio is in neither the progress document nor what is synced; a recording can be deleted on its own, and goes with its analysis.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-takes-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };
const wav = path.join(tmp, "a.wav");
writeWav(wav, renderGlides(Array.from({ length: 40 }, (_, i) => ({ midi: [69, 71, 73, 74][i % 4], cents: i % 4 === 1 ? 24 : 2, sec: 0.6 }))));

let srv = null;
const browser = await chromium.launch({ args: [...mic.chromiumArgs("inject"), "--autoplay-policy=no-user-gesture-required"] });
try {
  if (!BASE) srv = await serveStatic(ROOT);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 2 });
  await mic.attach(ctx, "inject", wav);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  page.on("dialog", (d) => d.accept());
  const load = async () => { await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`); await page.waitForFunction(() => typeof DB === "object" && typeof Takes === "object"); await page.evaluate(() => Takes.open()); await page.click('.tabs button[data-tab="piece"]'); };
  console.log(`Testing ${BASE || "this checkout"}`);
  await load();
  for (let i = 0; i < 2; i++) {
    await page.fill("#pcTitle", "Test Tune");
    await page.click("#pcStart");
    await page.waitForFunction(() => piece && piece.rec && piece.frames.filter((f) => f.m !== null).length > 200, null, { timeout: 20000 });
    await page.click("#pcStop");
    await page.waitForFunction((n) => Takes.count() === n, i + 1, { timeout: 10000 });
  }
  check("1. two performances recorded and kept", await page.evaluate(() => DB.pieces.length === 2 && DB.pieces.every((x) => Takes.has(x.id))));
  await page.evaluate(() => save()); await load();
  const kept = await page.evaluate(() => ({ n: Takes.count(), bytes: Takes.total(), space: $("#pcSpace").textContent, rows: document.querySelectorAll('#pcHistory [data-act="wipe"]').length }));
  check("1. still there after a reload, with the space used", kept.n === 2 && kept.rows === 2 && kept.bytes > 5000 && /2 recordings on this device, [\d.]+ [KM]B/.test(kept.space), kept);

  await page.click('#pcHistory .drow >> nth=0 >> [data-act="view"]');
  await page.waitForFunction(() => { const a = $("#pcAudio"); return a && isFinite(a.duration) && a.duration > 1 && a.currentTime < 0.5; }, null, { timeout: 10000 });
  check("2. a kept recording opens, and knows its length", true);
  await page.evaluate(() => { const n = document.querySelectorAll("#pcReport [data-t]"); n[Math.min(3, n.length - 1)].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await page.waitForFunction(() => !$("#pcAudio").paused && $("#pcAudio").currentTime > 0.2, null, { timeout: 5000 });
  check("2. a note's ▶ plays that spot", true);

  await page.waitForSelector("#pcThenNow [data-tn]");
  if (SHOTS) await page.locator("#pcReport").screenshot({ path: path.join(SHOTS, "then-now.png") });
  const urls = await page.evaluate(() => thenNow.urls);
  await page.click('#pcThenNow [data-tn="all"]');
  await page.waitForFunction((u) => !thenNow.audio.paused && thenNow.audio.src === u && thenNow.audio.currentTime > 0.2, urls[0], { timeout: 5000 });
  check("3. the earlier one first, and the other player stops", await page.evaluate(() => $("#pcAudio").paused && /Playing/.test($("#tnNow").textContent)));
  await page.waitForFunction((u) => !thenNow.audio.paused && thenNow.audio.src === u, urls[1], { timeout: 30000 });
  check("3. then this one", true);
  await page.waitForFunction(() => thenNow.at === -1, null, { timeout: 30000 });
  check("3. and it ends", await page.evaluate(() => thenNow.audio.paused && $("#tnNow").textContent === ""));
  await page.evaluate(() => { document.querySelector('[data-tn="30"]').click(); });
  await page.waitForFunction(() => thenNow.at === 0 && !thenNow.audio.paused);
  await page.click('#pcThenNow [data-tn="stop"]');
  check("3. Stop stops", await page.evaluate(() => thenNow.audio.paused && thenNow.at === -1));
  for (const [what, start, on] of [["a performance", () => $("#pcAudio").play(), () => !$("#pcAudio").paused], ["then and now", () => document.querySelector('[data-tn="all"]').click(), () => !thenNow.audio.paused && thenNow.at === 0]]) {
    for (const time of ["leaving the tab stops it", "again after coming back"]) {
      await page.evaluate(start); await page.waitForFunction(on, null, { timeout: 5000 });
      await page.click('.tabs button[data-tab="practice"]');
      await page.waitForTimeout(200);
      check(`3. ${what}: ${time}`, await page.evaluate(() => $("#pcAudio").paused && thenNow.audio.paused));
      await page.evaluate(() => { $("#pcAudio").pause(); thenNow.audio.pause(); });
      await page.click('.tabs button[data-tab="piece"]');
    }
  }

  check("4. no audio in the progress document", await page.evaluate(() => !/blob:|"buf"|"audio"/.test(JSON.stringify(DB)) && Object.keys(DB.pieces[0]).sort().join() === "audioOffset,id,report"), await page.evaluate(() => Object.keys(DB.pieces[0])));
  await page.click('#pcHistory .drow >> nth=1 >> [data-act="wipe"]');
  await page.waitForFunction(() => Takes.count() === 1);
  check("4. a recording goes alone; its analysis stays", await page.evaluate(() => DB.pieces.length === 2 && document.querySelectorAll('#pcHistory [data-act="wipe"]').length === 1));
  await page.click('#pcHistory .drow >> nth=0 >> [data-act="del"]');
  await page.waitForFunction(() => Takes.count() === 0);
  check("4. deleting a performance deletes its recording", await page.evaluate(() => DB.pieces.length === 1 && $("#pcSpace").textContent === ""));
  await load();
  check("4. and it stays deleted", await page.evaluate(() => Takes.count() === 0));
} finally {
  await browser.close();
  if (srv) await srv.close();
}
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
