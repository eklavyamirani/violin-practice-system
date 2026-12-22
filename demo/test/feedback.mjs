// Run: node demo/test/feedback.mjs [--url <app base URL>] [--shots <dir>]
// Fair feedback, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. An open string that rings flat is named as tuning, never as a finger; the results offer the tuning check.
//  2. The next run of the drill, at a tighter target, is compared with the last one: closer, and by which note.
//  3. Check my tuning: four open strings in any order, one flat and then tuned, end it; leaving it early works.
//  4. Drills that arrive with a sync can be practised at once, without a reload.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-feedback-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };
const wav = (name, passage, o) => { const f = path.join(tmp, `${name}.wav`); writeWav(f, renderGlides(passage, o)); return f; };

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
async function open(wavFile) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mic.attach(ctx, "inject", wavFile);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  await page.goto(`${BASE || srv.url.replace(/\/$/, "")}/index.html`);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  await page.evaluate(() => { DB.settings.view = "free"; DB.settings.mode = "flow"; DB.settings.handsFree = false; DB.settings.tier = 1; applyConfig(); renderAll(); });
  return { ctx, page };
}
const shot = async (page, sel, name) => { if (SHOTS) await page.locator(sel).screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const DRILL = { format: "fingerboard-coach/drill@1", title: "Feedback test", key: "D major", notes: [
  { note: "A4", string: "A", finger: 0 }, { note: "B4", string: "A", finger: 1, position: 1 }, { note: "C#5", string: "A", finger: 2, position: 1 }, { note: "D5", string: "A", finger: 3, position: 1 },
  { note: "C#5", string: "A", finger: 2, position: 1 }, { note: "B4", string: "A", finger: 1, position: 1 }, { note: "A4", string: "A", finger: 0 }] };

try {
  if (!BASE) srv = await serveStatic(ROOT);
  console.log(`Testing ${BASE || "this checkout"}`);
  const take = (open_, b) => [[69, open_], [71, b], [73, 4], [74, 3], [73, 4], [71, b], [69, open_]].map(([midi, cents]) => ({ midi, cents, sec: 0.5 }));
  let { ctx, page } = await open(wav("two-runs", [...take(-18, -23), { rest: 4 }, ...take(0, -7)]));
  await page.evaluate((d) => { importDrills(JSON.stringify(d)); }, DRILL);
  const play = async (tier) => {
    await page.evaluate(async ([t, title]) => { $("#results").hidden = true; selectEx(EXERCISES.find((e) => e.name === title).id, t); await startAudio(); startRun(); }, [tier, DRILL.title]);
    await page.waitForFunction(() => !$("#results").hidden, null, { timeout: 30000 });
    return page.evaluate(() => ({ text: $("#resultsBox").innerText, tips: $("#resultsBox .tips").innerText, button: !!document.querySelector("#resultsBox [data-tune]") }));
  };
  const a = await play(1);
  check("1. the flat open string is the tuning", /Your open A rang 1\d¢ flat/.test(a.tips) && a.button, a.tips);
  check("1. no finger advice for an open string", !/finger 0/.test(a.tips), a.tips);
  check("1. the fingered note still gets its advice", /B4 \(A string, finger 1, 1st\) lands 2\d¢ flat/.test(a.tips), a.tips);
  check("1. first run: nothing to compare with", !/last run/.test(a.text), a.text);
  await shot(page, "#resultsBox", "1-open-string");
  await page.waitForTimeout(1500); // let the last note ring out before the next run listens
  const b = await play(2);
  check("2. closer than the last run, and by which note", /Closer than your last run: average miss \d+\.\d¢ → \d+\.\d¢\. B4 went from 2\d¢ flat to \d¢ flat/.test(b.text), b.text.slice(0, 400));
  check("2. tuned: no tuning note", !b.button && !/open A/.test(b.tips), b.tips);
  await shot(page, "#resultsBox", "2-closer");
  await ctx.close();

  // Any order; the D rings 20¢ flat first, then in tune
  ({ ctx, page } = await open(wav("tuning", [{ midi: 69, cents: 1, sec: 1 }, { midi: 62, cents: -20, sec: 1.2 }, { midi: 55, cents: 2, sec: 1 }, { midi: 76, cents: -1, sec: 1 }, { rest: 1 }, { midi: 62, cents: 0, sec: 1.2 }])));
  check("3. a new day offers the tuning check", await page.locator("#msg [data-tune]").count() === 1, await page.locator("#msg").innerText());
  await page.click("#msg [data-tune]");
  await page.waitForFunction(() => calib && calib.strings && Object.keys(calib.strings).length === 4, null, { timeout: 15000 });
  const mid = await page.evaluate(() => ({ ...calib.strings, chips: document.querySelector(".tchips").innerText }));
  check("3. reads each string, the G too, and waits for the flat D", Math.abs(mid.D + 20) < 4 && Math.abs(mid.G - 2) < 4 && /D −\d+¢/.test(mid.chips), mid);
  await shot(page, ".target", "3-tuning");
  await page.waitForFunction(() => !calib, null, { timeout: 15000 });
  const done = await page.evaluate(() => ({ msg: $("#msg").innerText, day: DB.settings.tunedDay === dayKey() }));
  check("3. done when all four are in tune", /All four strings are in tune/.test(done.msg) && done.day, done);
  await page.waitForTimeout(100);
  check("3. the filter goes back to the drill's range", await page.evaluate(() => Math.abs(hp.frequency.value - RANGE.hp) < 1));
  await page.evaluate(() => startTuneCheck());
  await page.click("[data-tunestop]");
  check("3. Skip ends it", await page.evaluate(() => calib === null));

  await ctx.close();

  // A signed-in device whose account has a drill it hasn't seen (Claude's add_drills)
  if (!BASE) {
    ctx = await browser.newContext();
    page = await ctx.newPage();
    page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
    const jwt = `x.${Buffer.from(JSON.stringify({ sub: "t", exp: 4e9 })).toString("base64url")}.x`, json = (v) => ({ contentType: "application/json", body: JSON.stringify(v) });
    await page.addInitScript((t) => localStorage.setItem("fingerboard-coach.auth", JSON.stringify({ access: t, id: t, exp: 4e9 })), jwt);
    await page.route("**/runtime-config.json", (r) => r.fulfill(json({ oidcAuthority: "https://id.test", oidcClientId: "x", oidcRedirectUri: "x" })));
    await page.route("**/api/rpc/get_state", (r) => r.fulfill(json({ doc: { custom: [{ ...DRILL, title: "From Claude" }], customMeta: {} }, version: 3 })));
    await page.route("**/api/rpc/put_state", (r) => r.fulfill(json({ status: "ok", version: 4 })));
    await page.goto(`${srv.url.replace(/\/$/, "")}/index.html`);
    await page.waitForFunction(() => DB.custom.length === 1, null, { timeout: 10000 });
    check("4. a drill that arrives with a sync is a practice item at once", await page.evaluate(() => EXERCISES.some((e) => e.name === "From Claude")));
    await ctx.close();
  }
} finally {
  await browser.close();
  if (srv) await srv.close();
}
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
