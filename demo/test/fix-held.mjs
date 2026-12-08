// Run: node demo/test/fix-held.mjs [--url <app base URL>]
// Fix this progression with notes that are held, slurred or played without a stop: what gets counted.
//
// Why this exists. After trying the build of 2026-11-22 with a violin, the owner wrote: "The fix progression moves
// between note quickly so that playing one note correctly immediately switches to the next on the screen but the
// note I am playing isn't finished so it marks it incorrect and starts over". These seven scripted ways of playing
// were the attempt to make the app log a miss for a correct, held note. None does, on that build or since: the
// count was right, and what moved on too early was the screen (demo/test/fix-mode.mjs, check 13, covers that).
// So this is a record of what was tried and a guard on the count, NOT a reproduction of a logged miss. If a
// correct note is ever logged as a miss on a real violin, the cause is something this scripted audio doesn't have
// (a ringing string, a wrong note the microphone heard, a note judged while it settled): the practice log's
// `fixes` section then says which, repetition by repetition.
//
// Same set-up as fix-mode.mjs: headless Chromium, the demo kit's made-up practice history, scripted violin-like
// audio as the microphone. Without --url it serves this checkout; with --url it tests that app instead.
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import kit from "../kit/kit.mjs";
import { fixtureFor, STORE_KEY, DEMO_SETTINGS } from "../kit/serve.mjs";
import { drillId } from "../kit/audio/passages.mjs";
import { writeWav } from "../kit/audio/synth.mjs";
import { renderGlides } from "../kit/audio/glides.mjs";
import * as mic from "../runner/fake-mic.mjs";

const args = process.argv.slice(2), ui = args.indexOf("--url");
const BASE = ui >= 0 ? args[ui + 1].replace(/\/$/, "") : null;
const PATH_DRILL = drillId("pattern:1:23", "asc_desc"); // Stage 1, D string: the fixture's Watch line is F♯4, approached from E4
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-held-"));
let bad = 0, n = 0;
const check = (name, ok, got) => { n++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// from (a) → target (b), the target 2¢ sharp: in tune at every tolerance. Each case is a way of playing it.
const times = (k, f) => Array.from({ length: k }, f).flat();
const CASES = (a, b) => [
  { name: "both notes held long (2.5 s and 3 s), a bow each", want: 3,
    passage: times(3, () => [{ midi: a, cents: 0, sec: 2.5 }, { midi: b, cents: 2, sec: 3 }, { rest: 0.8 }]) },
  { name: "slurred with no gap, the target held 2.3 s", want: 3, gap: 0,
    passage: times(3, () => [{ midi: a, path: [[0, 0], [1200, 0], [1215, (b - a) * 100 + 2], [4000, (b - a) * 100 + 2]], sec: 3.5 }, { rest: 0.8 }]) },
  { name: "a short first note (0.35 s), the target held 2 s", want: 3,
    passage: times(3, () => [{ midi: a, cents: 0, sec: 0.35 }, { midi: b, cents: 2, sec: 2 }, { rest: 0.8 }]) },
  { name: "the target held 1.5 s, only a 0.35 s stop before the next try", want: 3,
    passage: times(3, () => [{ midi: a, cents: 0, sec: 0.8 }, { midi: b, cents: 2, sec: 1.5 }, { rest: 0.35 }]) },
  { name: "first note, target, back to the first note, then a stop", want: 3,
    passage: times(3, () => [{ midi: a, cents: 0, sec: 1 }, { midi: b, cents: 2, sec: 1 }, { midi: a, cents: 0, sec: 1 }, { rest: 0.8 }]) },
  // No stop at all: only the first try is listened to (the app waits for 0.3 s of quiet between tries, so one
  // long note can't count twice). Nothing is a miss; the panel says "Not listening yet".
  { name: "back and forth for 12 s without stopping, a bow each", want: 1,
    passage: times(6, () => [{ midi: a, cents: 0, sec: 1 }, { midi: b, cents: 2, sec: 1 }]) },
  { name: "back and forth for 12 s without stopping, slurred", want: 1, gap: 0,
    passage: [{ midi: a, path: times(12, (_, i) => [[i * 1000, i % 2 ? (b - a) * 100 + 2 : 0], [i * 1000 + 985, i % 2 ? (b - a) * 100 + 2 : 0]]), sec: 12 }] },
];

let srv = null, db = null;
async function open(browser, wav) {
  const ctx = await browser.newContext({ viewport: kit.viewport });
  await mic.attach(ctx, "inject", wav);
  let page;
  if (BASE) {
    await ctx.addInitScript(({ key, value }) => { if (!sessionStorage.getItem("fixTestSeeded")) { localStorage.setItem(key, value); sessionStorage.setItem("fixTestSeeded", "1"); } },
      { key: STORE_KEY, value: JSON.stringify(db) });
    page = await ctx.newPage();
    await page.goto(`${BASE}/index.html`);
  } else {
    page = await ctx.newPage();
    await page.goto(srv.loadUrl());
  }
  await kit.ready(page);
  await page.evaluate((x) => selectEx(x), PATH_DRILL);
  return { ctx, page };
}

const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
try {
  if (BASE) { db = { ...(await fixtureFor(undefined, { browser })).progress, settings: { ...DEMO_SETTINGS } }; console.log(`Testing ${BASE}`); }
  else { srv = await kit.start({ browser }); console.log(`Testing this checkout (${srv.url})`); }

  const silence = path.join(tmp, "silence.wav");
  writeWav(silence, renderGlides([{ rest: 1 }], { leadIn: 0.2, tail: 1 }));
  let { ctx, page } = await open(browser, silence);
  const pair = await page.evaluate(() => { const ex = exById(DB.selected), w = Fix.watchOut(ex.notes, DB.notes), a = w && Fix.approach(ex.notes, w.it); return w && a && { from: a.midi, target: w.it.midi, name: `${noteName(a.midi)} → ${noteName(w.it.midi)}`, tol: drillTol(ex) }; });
  await ctx.close();
  if (!pair) throw new Error("The fixture's drill has no Watch line with an approach note.");
  console.log(`     Fix this progression ${pair.name}, tolerance ±${pair.tol}¢`);

  for (const c of CASES(pair.from, pair.target)) {
    const file = path.join(tmp, "case.wav");
    writeWav(file, renderGlides(c.passage, { leadIn: 1.2, tail: 30, ...(c.gap !== undefined ? { gap: c.gap } : {}) }));
    ({ ctx, page } = await open(browser, file));
    await page.click("#fixMoveBtn");
    await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
    const playing = c.passage.reduce((s, x) => s + (x.rest ?? x.sec) + (x.rest ? 0 : c.gap ?? 0.08), 0);
    await page.waitForTimeout((1.2 + playing + 1.5) * 1000);
    const got = await page.evaluate(() => ({ reps: fix.reps, clean: Fix.clean(fix), misses: Fix.misses(fix), sets: fix.sets, count: fix.count, set: fix.set || 3 }));
    console.log(`     ${c.name}: ${JSON.stringify(got.reps)}`);
    check(`${c.name}: no miss, the set is never emptied`, got.misses === 0 && got.reps.every((r) => r.ok && r.wrong === undefined && r.s === undefined), got);
    check(`${c.name}: ${c.want} counted${c.want === 1 ? " (the rest come before any quiet, so they are not tries)" : ""}`, got.clean === c.want && got.sets * got.set + got.count === c.want, got);
    await ctx.close();
  }
} finally {
  if (srv) await srv.close();
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} passed`);
process.exit(bad ? 1 : 0);
