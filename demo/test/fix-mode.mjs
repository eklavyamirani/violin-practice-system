// Run: node demo/test/fix-mode.mjs [--url <app base URL>]
// The Watch line and Fix mode end to end: headless Chromium, the demo kit's synthetic practice history, and
// scripted violin-like audio fed to the page as its microphone. Checks the acceptance criteria of proposal #27
// (miss, set reset, break, nothing scored in the break, three-miss break, done, the progression, what ends a
// fix, and that fix repetitions leave the note history, XP, medals, path and practice log alone), in Path and in
// Free practice; that a finger that lands off and slides in is a miss (#44's touchdown rule); the setting for
// how many clean tries in a row fill a set (3 unless changed in the Fix panel); and that the screen stays on a
// note that was accepted for as long as it is still sounding, says when a try is counted, and says when playing
// on without a stop is not being listened to; and that in the break and when done the card's note name and the
// fingering under it are one note's (#52).
//
// Without --url it serves this checkout. With --url (e.g. a preview) it tests that app instead; the history is
// put into this test browser's own storage before the page loads, so nothing is loaded on the server.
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
const PATH_DRILL = drillId("pattern:1:23", "asc_desc"); // Stage 1, D string: the fixture's high 2nd finger lands sharp here
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-fix-"));
let bad = 0, n = 0;
const check = (name, ok, got) => { n++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };
const log = (s) => console.log(`     ${s}`);

/**
 * Repetitions of the target (or of from → target), each followed by a rest so the app hears the bow stop.
 * reps: cents, [wrong midi, cents] (a wrong note on the way) or { path: [[ms, cents], ...] } (the finger slides).
 */
function fixWav(name, target, { from = null, fromSec = 0.7, fromCents = 0, reps, breakAfter = 4, breakSec = 10.8, sec = 0.8, rest = 0.6, leadIn = 1.2, extra = [] }) {
  const passage = [];
  reps.forEach((cents, i) => {
    if (from) passage.push({ midi: from.midi, cents: fromCents, sec: fromSec });
    if (Array.isArray(cents)) passage.push({ midi: cents[0], cents: 0, sec: 0.5 }); // a wrong note on the way
    passage.push(cents && cents.path ? { midi: target.midi, path: cents.path, sec } : { midi: target.midi, cents: Array.isArray(cents) ? cents[1] : cents, sec });
    passage.push({ rest: i + 1 === breakAfter ? breakSec : rest });
  });
  passage.push(...extra);
  const file = path.join(tmp, `${name}.wav`);
  writeWav(file, renderGlides(passage, { leadIn, tail: 30 }));
  return file;
}

let srv = null, db = null;
async function open(browser, wav, { view = "path" } = {}) {
  const ctx = await browser.newContext({ viewport: kit.viewport });
  if (wav) await mic.attach(ctx, "inject", wav);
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
  if (view === "free") {
    // Free practice in G major on the D and A strings in 1st position: the same physical spots as the Path skill
    await page.evaluate(() => { DB.settings.view = "free"; DB.cfg = { tonic: "G", type: "major", strings: ["D", "A"], positions: [1] }; applyConfig(); renderAll(); });
    const id = await page.evaluate(() => (EXERCISES.find((e) => !e.hunt && !e.rhythm && !e.custom && e.notes.some((x) => x.string === "D") && Fix.watchOut(e.notes, DB.notes)) || {}).id);
    await page.evaluate((x) => selectEx(x), id);
  } else await page.evaluate((x) => selectEx(x), PATH_DRILL);
  return { ctx, page };
}

const progress = (page) => page.evaluate(() => JSON.stringify({ notes: DB.notes, xp: DB.xp, ex: DB.ex, path: DB.path, log: DB.log.length, runs: DB.runs, days: DB.days, sessions: DB.sessions.length }));
const watchInfo = (page) => page.evaluate(() => {
  const ex = exById(DB.selected), w = Fix.watchOut(ex.notes, DB.notes), a = w && Fix.approach(ex.notes, w.it);
  const chip = document.querySelector("#path .chip.watch");
  return { drill: drillLabel(ex), shown: !$("#watchOut").hidden, text: $("#watchOut").innerText, chip: chip && chip.innerText, tol: drillTol(ex),
    target: w && { midi: w.it.midi, name: noteName(w.it.midi), key: w.it.key, avg: Math.round(w.avg), n: w.n }, from: a && { midi: a.midi, name: noteName(a.midi) },
    buttons: [...document.querySelectorAll("#watchOut button")].map((b) => b.id) };
});

// Follows a fix until it is done (or the time runs out), keeping each new state
async function follow(page, until = (s) => s.phase === "done", ms = 45000) {
  await page.waitForFunction(() => fix !== null, null, { timeout: 10000 }); // the button opens the microphone first
  const seen = [], t0 = Date.now();
  for (;;) {
    const s = await page.evaluate(() => fix && { phase: fix.phase, sets: fix.sets, count: fix.count, reps: fix.reps.length, misses: Fix.misses(fix), last: fix.last && fix.last.cents !== null ? Math.round(fix.last.cents) : null, why: fix.breakWhy, kind: fix.kind, run: !!run });
    if (s && (!seen.length || JSON.stringify(seen.at(-1)) !== JSON.stringify(s))) seen.push(s);
    if (!s || until(s) || Date.now() - t0 > ms) break;
    await page.waitForTimeout(40);
  }
  return seen;
}

const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
try {
  if (BASE) { db = { ...(await fixtureFor(undefined, { browser })).progress, settings: { ...DEMO_SETTINGS } }; console.log(`Testing ${BASE}`); }
  else { srv = await kit.start({ browser }); console.log(`Testing this checkout (${srv.url})`); }

  // ---------- Watch line (criteria 1–4) ----------
  let { ctx, page } = await open(browser, null);
  const W = await watchInfo(page);
  log(`${W.drill}: ${W.text.split("\n")[0]}`);
  check("1. Watch line names the note, the amount and which way", W.shown && W.target && /Watch .+ string, finger .+ landings averaged [+−-]?\d+¢ (sharp|flat)\. Aim a hair (lower|higher)/.test(W.text), W);
  check("2. that note's chip is marked", !!W.chip && /[↑↓]/.test(W.chip), W.chip);
  check("5. both buttons on the Watch line", W.buttons.includes("fixNoteBtn") && W.buttons.includes("fixMoveBtn"), W.buttons);
  const quietDrill = await page.evaluate(() => { const ex = EXERCISES.find((e) => !e.hunt && !e.rhythm && e.notes.length && !Fix.watchOut(e.notes, DB.notes)); if (!ex) return null; selectEx(ex.id); return { drill: drillLabel(ex), shown: !$("#watchOut").hidden }; });
  check("3. nothing shows for a drill with no consistent miss", quietDrill && !quietDrill.shown, quietDrill);
  await page.evaluate((x) => selectEx(x), PATH_DRILL);
  const during = await page.evaluate(async () => { await startAudio(); startRun(); const r = { shown: !$("#watchOut").hidden, marked: !!document.querySelector("#path .chip.watch") }; stopRun(); return r; });
  check("3. nothing shows during a run", !during.shown && !during.marked, during);
  // A clean run's landings: the line updates (here a run of in-tune target landings pulls the average in)
  const upd = await page.evaluate((key) => { const before = Fix.watchOut(exById(DB.selected).notes, DB.notes).avg; DB.notes[key].recent.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0); DB.notes[key].recent.splice(0, 10); buildPath(); const w = Fix.watchOut(exById(DB.selected).notes, DB.notes); return { before, after: w ? w.avg : null, shown: !$("#watchOut").hidden }; }, W.target.key);
  check("4. the line follows the note history (rebuilt after a run)", upd.after === null ? !upd.shown : Math.abs(upd.after) < Math.abs(upd.before), upd);
  await ctx.close();

  const T = W.target, FROM = W.from;
  log(`target ${T.name} (${T.key}), average ${T.avg}¢ over ${T.n}; approach ${FROM && FROM.name}; tolerance ±${W.tol}¢`);

  // ---------- Fix this note: miss, 3 clean, break, 3 clean (criteria 5–7, 9) ----------
  ({ ctx, page } = await open(browser, fixWav("note", T, { reps: [30, 3, -2, 4, 2, -3, 1] })));
  let before = await progress(page);
  await page.click("#fixNoteBtn");
  let seen = await follow(page);
  log(`states: ${seen.map((s) => `${s.phase}${s.phase === "break" ? `(${s.why})` : ""} ${s.sets}/${s.count} reps ${s.reps}`).filter((x, i, a) => a.indexOf(x) === i).join(" → ")}`);
  check("6. +30¢ is a miss and empties the set", seen.some((s) => s.reps === 1 && s.misses === 1 && s.count === 0 && s.last >= 20), seen.slice(0, 4));
  check("7. three clean fill set 1, then a 10-second break", seen.some((s) => s.phase === "break" && s.sets === 1 && s.why === "set"), seen.map((s) => s.phase));
  const brk = seen.filter((s) => s.phase === "break");
  check("7. nothing scored during the break", brk.length > 0 && brk.every((s) => s.reps === 4), brk);
  check("7. after set 2 the fix is done", seen.at(-1).phase === "done" && seen.at(-1).sets === 2 && seen.at(-1).reps === 7, seen.at(-1));
  check("hands-free never starts a run during a fix", seen.every((s) => !s.run));
  let panel = await page.$eval("#fixPanel", (e) => e.innerText);
  check("7. done panel says to come back once or twice more today", /Done for now/.test(panel) && /once or twice more today/.test(panel), panel);
  check("9. note history, XP, medals, path and practice log untouched", (await progress(page)) === before, "changed");
  await page.click("#fixStop");
  let after = await page.evaluate(() => ({ fixes: DB.fixes, watch: $("#watchOut").innerText, fix: !!fix }));
  const rec = after.fixes[0];
  check("9. the fix is logged apart, every repetition's cents", after.fixes.length === 1 && rec.done && rec.clean === 6 && rec.misses === 1 && rec.kind === "note" && rec.reps.length === 7 && rec.reps[0].c >= 20 && !rec.reps[0].ok, rec);
  check("9. the Watch line still judges from real drills and counts today's fix", /Fixed 1× today/.test(after.watch) && /averaged/.test(after.watch), after.watch);
  log(`logged: ${JSON.stringify({ note: rec.note, kind: rec.kind, tol: rec.tol, cents: rec.reps.map((r) => r.c) })}`);
  await ctx.close();

  // ---------- Three misses in a row: a break (criterion 8) ----------
  ({ ctx, page } = await open(browser, fixWav("misses", T, { reps: [30, 28, 33, 2], breakAfter: 99 })));
  await page.click("#fixNoteBtn");
  seen = await follow(page, (s) => s.phase === "break", 20000);
  check("8. three misses in a row: a 10-second break", seen.at(-1).phase === "break" && seen.at(-1).why === "misses" && seen.at(-1).misses === 3 && seen.at(-1).count === 0, seen.at(-1));
  panel = await page.$eval("#fixPanel", (e) => e.innerText);
  check("8. the break counts down", /misses in a row/.test(panel) && /\d+ s/.test(panel), panel);
  await page.keyboard.press("Escape");
  after = await page.evaluate(() => ({ fix: !!fix, fixes: DB.fixes.length, done: DB.fixes[0] && DB.fixes[0].done, panel: !$("#fixPanel").hidden }));
  check("10. Escape ends a fix (logged, not done)", !after.fix && !after.panel && after.fixes === 1 && after.done === false, after);
  await ctx.close();

  // ---------- A wrong note on the way ----------
  ({ ctx, page } = await open(browser, fixWav("wrong", T, { reps: [[T.midi - 1, 0], 2], breakAfter: 99 })));
  await page.click("#fixNoteBtn");
  seen = await follow(page, (s) => s.reps >= 2, 15000);
  const wr = await page.evaluate(() => fix.reps);
  check("6. a wrong note on the way is a miss, the next clean one counts", wr.length === 2 && !wr[0].ok && wr[0].wrong === T.midi - 1 && wr[1].ok, wr);
  await ctx.close();

  // ---------- A finger that lands off and slides in (landing.js, #44) ----------
  // Lands 20¢ off on the Watch line's side, then slides to in tune within 0.2 s: no longer a clean repetition
  const side = T.avg > 0 ? 1 : -1;
  ({ ctx, page } = await open(browser, fixWav("slide", T, { reps: [{ path: [[0, 20 * side], [100, 20 * side], [180, 0]] }, 2], breakAfter: 99 })));
  await page.click("#fixNoteBtn");
  seen = await follow(page, (s) => s.reps >= 2, 15000);
  const sl = await page.evaluate(() => ({ reps: fix.reps, panel: $("#fixPanel").innerText }));
  log(`slid then clean: ${JSON.stringify(sl.reps)}`);
  check("11. lands 20¢ off and slides in: a miss, slide kept", sl.reps.length === 2 && !sl.reps[0].ok && Math.abs(sl.reps[0].c - 20 * side) <= 6 && Math.abs(sl.reps[0].s) >= 15, sl.reps[0]);
  check("11. a clean placement after it still counts", sl.reps[1] && sl.reps[1].ok && !("s" in sl.reps[1]), sl.reps[1]);
  await page.click("#fixStop");
  const slog = await page.evaluate(() => DB.fixes[0].reps);
  check("11. the log keeps where it landed and the slide", slog[0].c === sl.reps[0].c && slog[0].s === sl.reps[0].s && !slog[0].ok, slog);
  await ctx.close();

  // ---------- The setting: how many clean tries in a row fill a set ----------
  ({ ctx, page } = await open(browser, fixWav("setting", T, { reps: [2, 1, 3, -2], breakAfter: 2, leadIn: 3 })));
  await page.click("#fixNoteBtn");
  await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
  const setUi = () => page.evaluate(() => ({ set: fix && fix.set, saved: JSON.parse(localStorage.getItem(STORE_KEY)).settings.fixSet, shown: ($("#fixSetVal") || {}).innerText,
    dots: [...document.querySelectorAll("#fixPanel .fxsets > span")].map((x) => x.querySelectorAll(".on, .off").length), why: ($("#fixPanel .fxwhy") || {}).innerText,
    minus: ($('#fixPanel [data-fixset="-1"]') || {}).disabled, plus: ($('#fixPanel [data-fixset="1"]') || {}).disabled }));
  // (guarded, so that against a build without the setting these checks fail instead of stopping the run)
  const press = (d, times = 12) => page.evaluate(([d, times]) => { for (let i = 0; i < times; i++) { const b = $(`#fixPanel [data-fixset="${d}"]`); if (b && !b.disabled) b.click(); } }, [d, times]);
  let su = await setUi();
  check("12. the default is 3 clean tries in a row, shown in the Fix panel", su.set === 3 && su.shown === "3" && su.dots.join() === "3,3" && /^3 clean in a row/.test(su.why), su);
  await press(-1, 1);
  su = await setUi();
  check("12. − makes it 2: the panel, the running fix and the saved setting follow", su.set === 2 && su.saved === 2 && su.shown === "2" && su.dots.join() === "2,2" && /^2 clean in a row.*her number is 3/.test(su.why), su);
  seen = await follow(page);
  log(`set to 2: ${seen.map((s) => `${s.phase}${s.phase === "break" ? `(${s.why})` : ""} ${s.sets}/${s.count} reps ${s.reps}`).filter((x, i, a) => a.indexOf(x) === i).join(" → ")}`);
  check("12. two clean fill set 1 (a break), two more and the fix is done", seen.some((s) => s.phase === "break" && s.why === "set" && s.sets === 1 && s.reps === 2) && seen.at(-1).phase === "done" && seen.at(-1).reps === 4, seen.map((s) => [s.phase, s.sets, s.reps]));
  await page.click("#fixStop");
  const srec = await page.evaluate(() => ({ set: DB.fixes[0].set, done: DB.fixes[0].done, log: practiceLog().fixes.at(-1).cleanInARow }));
  check("12. the fix log and the practice log say it was sets of 2", srec.set === 2 && srec.done && srec.log === 2, srec);
  await page.reload();
  await kit.ready(page);
  await page.evaluate((x) => selectEx(x), PATH_DRILL);
  await page.click("#fixNoteBtn");
  await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
  su = await setUi();
  check("12. the setting is kept after a reload", su.set === 2 && su.shown === "2" && su.dots.join() === "2,2", su);
  await press(1);
  su = await setUi();
  check("12. + stops at 10", su.set === 10 && su.saved === 10 && su.plus === true && su.dots.join() === "10,10", su);
  await press(-1);
  su = await setUi();
  check("12. − stops at 1", su.set === 1 && su.saved === 1 && su.minus === true && su.dots.join() === "1,1", su);
  await ctx.close();

  // ---------- Fix this progression (criterion 5) ----------
  ({ ctx, page } = await open(browser, fixWav("progression", T, { from: FROM, reps: [2, 3, -1, 1, 2, -2], breakAfter: 3 })));
  before = await progress(page);
  await page.click("#fixMoveBtn");
  seen = await follow(page);
  check(`5. progression ${FROM.name} → ${T.name}: 6 clean, done`, seen.at(-1).phase === "done" && seen.at(-1).reps === 6 && seen.at(-1).kind === "progression", seen.at(-1));
  check("hands-free never starts a run during the progression", seen.every((s) => !s.run));
  check("9. progression leaves progress untouched", (await progress(page)) === before, "changed");
  await ctx.close();

  // ---------- A note that isn't finished stays on the screen (the owner's try, 2026-11-22) ----------
  // Both notes are held well after the app has accepted them. The count was always right; the screen was not: the
  // card moved to the next note at once, and the tuner read the note still sounding against it (for notes a
  // semitone apart: "−95¢, Flat" in red on a correct note). Checked a whole tone apart and a semitone apart.
  for (const semitone of [false, true]) {
    ({ ctx, page } = await open(browser, null));
    // The semitone pair: the same drill's next note up, made the watched note for this test
    if (semitone) await page.evaluate((midi) => { const g = exById(DB.selected).notes.find((x) => x.midi === midi + 1); DB.notes[g.key] = { ...(DB.notes[g.key] || {}), recent: Array(20).fill(14) }; buildPath(); }, T.midi);
    const H = await watchInfo(page);
    await ctx.close();
    const apart = `${H.from.name} → ${H.target.name}`;
    ({ ctx, page } = await open(browser, fixWav(`held${+semitone}`, H.target, { from: H.from, fromSec: 1.6, fromCents: 5 * Math.sign(H.target.midi - H.from.midi), reps: [2, 3, -1], sec: 2, breakAfter: 99 })));
    if (semitone) await page.evaluate((key) => { DB.notes[key] = { ...(DB.notes[key] || {}), recent: Array(20).fill(14) }; buildPath(); }, H.target.key);
    await page.click("#fixMoveBtn");
    await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
    // Every frame in which a note is clearly heard: what the app is doing and what the screen says
    await page.evaluate(() => {
      window.__screen = [];
      const tick = () => {
        if (fix && smooth !== null && Math.abs(smooth - Math.round(smooth)) <= 0.3)
          window.__screen.push({ phase: fix.phase, step: fix.step, hears: Math.round(smooth), card: $("#bigNote").innerText.replace(/\s+/g, ""), dir: $("#dir").innerText, cents: $("#cents").innerText, reps: fix.reps.length, misses: Fix.misses(fix), line: ($("#fxDo") || {}).innerText || "" });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    seen = await follow(page, (s) => s.phase === "break", 20000);
    const scr = await page.evaluate(() => window.__screen);
    const fromHeld = scr.filter((x) => x.phase === "play" && x.step === 1 && x.hears === H.from.midi), targetHeld = scr.filter((x) => x.phase === "quiet" && x.hears === H.target.midi);
    const off = (x, name) => x.card !== name || !/In tune ✓/.test(x.dir);
    const say = (a) => a.length ? `${a.length} frames, e.g. card ${a[0].card}, tuner "${a[0].cents}" "${a[0].dir}"` : "none";
    log(`${apart}: first note still sounding after it was accepted: ${fromHeld.length} frames; target still sounding after it was judged: ${targetHeld.length} frames`);
    check(`13. ${apart}: both notes were held long after they were accepted`, fromHeld.length >= 30 && targetHeld.length >= 30, [fromHeld.length, targetHeld.length]);
    check(`13. ${apart}: the first note stays on the card, in tune, until the player leaves it`, fromHeld.length > 0 && !fromHeld.some((x) => off(x, H.from.name)), say(fromHeld.filter((x) => off(x, H.from.name))));
    check(`13. ${apart}: the target stays on the card, in tune, until the bow stops`, targetHeld.length > 0 && !targetHeld.some((x) => off(x, H.target.name)), say(targetHeld.filter((x) => off(x, H.target.name))));
    const wrongly = scr.filter((x) => (x.hears === H.from.midi || x.hears === H.target.midi) && /Flat|Sharp/.test(x.dir)); // (between the two, the pitch passes through for a frame)
    check(`13. ${apart}: neither note, in tune, is ever shown as flat or sharp against the other`, !wrongly.length, say(wrongly));
    const next = scr.filter((x) => x.phase === "play" && x.step === 0 && x.reps > 0);
    check(`13. ${apart}: after the quiet the card is back on the first note`, next.length > 0 && next.every((x) => x.card === H.from.name), say(next.filter((x) => x.card !== H.from.name)));
    check(`13. ${apart}: three held, correct repetitions are three clean ones, the set is never emptied`, seen.at(-1).phase === "break" && seen.at(-1).why === "set" && seen.at(-1).reps === 3 && seen.every((s) => s.misses === 0), seen.at(-1));
    const told = targetHeld.filter((x) => !/counted/.test(x.line) || !/Stop the bow/.test(x.line));
    check(`13. ${apart}: while a counted target is still held, the panel says it is counted and to stop the bow`, targetHeld.length > 0 && !told.length, told.length ? `${told.length} frames, e.g. "${told[0].line}"` : "none");
    await ctx.close();
  }
  // Playing on without stopping: the app waits for 0.3 s of quiet before it listens again (unchanged). It used to
  // ignore what was played without a word; now the panel says that it is not listening yet.
  {
    const on = [T.midi, FROM.midi, T.midi, FROM.midi, T.midi].map((midi) => ({ midi, cents: midi === T.midi ? 2 : 0, sec: 0.9 }));
    ({ ctx, page } = await open(browser, fixWav("playon", T, { from: FROM, fromSec: 0.9, reps: [], extra: [{ midi: FROM.midi, cents: 0, sec: 0.9 }, ...on, { rest: 0.9 }, { midi: FROM.midi, cents: 0, sec: 0.7 }, { midi: T.midi, cents: 1, sec: 0.8 }, { rest: 0.8 }] })));
    await page.click("#fixMoveBtn");
    await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
    await page.evaluate(() => {
      window.__screen = [];
      const tick = () => {
        if (fix && smooth !== null && Math.abs(smooth - Math.round(smooth)) <= 0.3) window.__screen.push({ phase: fix.phase, hears: Math.round(smooth), reps: fix.reps.length, line: ($("#fxDo") || {}).innerText || "" });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    seen = await follow(page, (s) => s.reps >= 2, 20000);
    const scr = await page.evaluate(() => window.__screen);
    const playedOn = scr.filter((x) => x.phase === "quiet" && x.hears === FROM.midi), said = playedOn.filter((x) => /Not listening yet/.test(x.line));
    log(`played on without a stop: ${playedOn.length} frames on ${FROM.name} before any quiet; "Not listening yet" shown in ${said.length} of them`);
    check("13. playing on without a stop: the panel says it is not listening yet", playedOn.length >= 30 && said.length >= playedOn.length * 0.7, [playedOn.length, said.length, playedOn[0] && playedOn[0].line]);
    check("13. playing on without a stop: those tries still don't count (the quiet gap is unchanged)", playedOn.every((x) => x.reps === 1) && seen.map((s) => `${s.phase} ${s.reps}`).filter((x, i, a) => a.indexOf(x) === i).join() === "play 0,quiet 1,play 1,quiet 2", seen.map((s) => [s.phase, s.reps]));
    check("13. after a stop the next try counts", seen.at(-1).reps === 2 && seen.every((s) => s.misses === 0) && !scr.filter((x) => x.phase === "play").some((x) => /Not listening yet/.test(x.line)), seen.at(-1));
    await ctx.close();
  }

  // ---------- In the break and when done, the card's name and its fingering are one note's (#52) ----------
  // The last note of each set is held into the break (and into "Done for now"), and a note that is not part of the
  // fix is played in the break and after the fix is done. The card used to keep the first note's fingering and
  // take the name of whatever was heard: "F♯" over "D string · finger 1".
  {
    const STRAY = T.midi + 3, rep = (cents, sec = 0.8) => [{ midi: FROM.midi, cents: 0, sec: 0.7 }, { midi: T.midi, cents, sec }];
    const passage = [...rep(2), { rest: 0.6 }, ...rep(3), { rest: 0.6 }, ...rep(-1, 2.5), { rest: 1.5 }, { midi: STRAY, cents: 0, sec: 1.5 }, { rest: 5.6 },
      ...rep(1), { rest: 0.6 }, ...rep(2), { rest: 0.6 }, ...rep(0, 2.5), { rest: 1 }, { midi: STRAY, cents: 0, sec: 1.5 }, { rest: 1 }];
    const file = path.join(tmp, "card.wav");
    writeWav(file, renderGlides(passage, { leadIn: 1.2, tail: 30 }));
    ({ ctx, page } = await open(browser, file));
    await page.click("#fixMoveBtn");
    await page.waitForFunction(() => fix !== null, null, { timeout: 10000 });
    // Every frame of a break and of "done": the card's name, the fingering line under it, and what is heard
    await page.evaluate(() => {
      window.__card = [];
      const tick = () => {
        if (fix && (fix.phase === "break" || fix.phase === "done"))
          window.__card.push({ phase: fix.phase, hears: smooth === null ? null : Math.abs(smooth - Math.round(smooth)) <= 0.3 ? Math.round(smooth) : "between", card: $("#bigNote").innerText.replace(/\s+/g, ""), fing: ($("#fing .big") || {}).innerText || "", dir: $("#dir").innerText });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    seen = await follow(page);
    await page.waitForFunction((m) => fix && fix.phase === "done" && window.__card.some((x) => x.phase === "done" && x.hears === m) && smooth === null, STRAY, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    const { rows, notes } = await page.evaluate(() => ({ rows: window.__card, notes: fix.steps.map((it) => ({ midi: it.midi, name: noteName(it.midi), fing: `${it.string} string · finger ${fingerLabel(it)}` })) }));
    const [first, target] = notes, is = (x, note) => x.card === note.name && x.fing === note.fing;
    const say = (a) => a.length ? `${a.length} frames, e.g. card "${a[0].card}" over "${a[0].fing}" while hearing ${a[0].hears} (${a[0].phase})` : "none";
    const brk = rows.filter((x) => x.phase === "break"), done = rows.filter((x) => x.phase === "done");
    const part = (list) => ({ held: list.filter((x) => x.hears === target.midi), silent: list.filter((x) => x.hears === null), stray: list.filter((x) => x.hears === STRAY) });
    const B = part(brk), D = part(done);
    log(`${first.name} (${first.fing}) → ${target.name} (${target.fing}); break: ${B.held.length} frames with ${target.name} still sounding, ${B.silent.length} silent, ${B.stray.length} with another note; done: ${D.held.length}, ${D.silent.length}, ${D.stray.length}`);
    check("14. the fix ran: a break after set 1, done after set 2, six clean, no miss", seen.some((s) => s.phase === "break" && s.why === "set") && seen.at(-1).phase === "done" && seen.at(-1).reps === 6 && seen.every((s) => s.misses === 0), seen.at(-1));
    check("14. the two notes have different fingerings, and each part of the break and of done was seen", first.fing !== target.fing && [B.held, B.silent, B.stray, D.held, D.silent, D.stray].every((a) => a.length >= 20), [first, target, [B.held, B.silent, B.stray, D.held, D.silent, D.stray].map((a) => a.length)]);
    const split = rows.filter((x) => !is(x, first) && !is(x, target));
    check("14. in the break and when done, the card's name and the fingering under it are always one note's", rows.length > 0 && !split.length, say(split));
    check(`14. break: while ${target.name} still sounds the card is ${target.name} with its own fingering`, B.held.length > 0 && B.held.every((x) => is(x, target)), say(B.held.filter((x) => !is(x, target))));
    check(`14. break: once it stops, the card is the next try's first note, ${first.name}, with its fingering`, B.silent.length > 0 && B.silent.every((x) => is(x, first)), say(B.silent.filter((x) => !is(x, first))));
    check("14. break: another note played in it doesn't take the card; the tuner says what it hears", B.stray.length > 0 && B.stray.every((x) => is(x, first) && /^Hearing /.test(x.dir)), say(B.stray.filter((x) => !is(x, first) || !/^Hearing /.test(x.dir))));
    check(`14. done: the card is ${target.name} with its own fingering, while it sounds, in silence and over another note`, done.length > 0 && done.filter((x) => x.hears !== "between").every((x) => is(x, target)), say(done.filter((x) => !is(x, target))));
    await ctx.close();
  }

  // ---------- Free practice, and what ends a fix (criterion 10) ----------
  ({ ctx, page } = await open(browser, fixWav("free", T, { reps: [1, 2, 3, 1], breakAfter: 99 }), { view: "free" }));
  const FW = await watchInfo(page);
  log(`free practice: ${FW.drill}: ${FW.text.split("\n")[0]}`);
  check("Free practice: the Watch line and Fix buttons show too", FW.shown && FW.buttons.includes("fixNoteBtn"), FW);
  await page.click("#fixNoteBtn");
  seen = await follow(page, (s) => s.reps >= 1, 15000);
  check("Free practice: a fix repetition is heard", seen.at(-1).reps >= 1, seen.at(-1));
  await page.click("#startBtn").catch(() => {});
  let ends = await page.evaluate(async () => { const r0 = { fix: !!fix, startHidden: $("#startBtn").hidden }; await startAudio(); startRun(); return { ...r0, after: !!fix, run: !!run }; });
  check("10. starting a run ends a fix", ends.startHidden && !ends.after && ends.run, ends);
  ends = await page.evaluate(async () => { stopRun(); $("#fixNoteBtn").click(); await new Promise((r) => setTimeout(r, 300)); const on = !!fix; const other = EXERCISES.find((e) => e.id !== DB.selected && !e.hunt); selectEx(other.id); return { on, after: !!fix }; });
  check("10. choosing another drill ends a fix", ends.on && !ends.after, ends);
  ends = await page.evaluate(async () => { selectEx(EXERCISES.find((e) => !e.hunt && !e.rhythm && Fix.watchOut(e.notes, DB.notes)).id); $("#fixNoteBtn").click(); await new Promise((r) => setTimeout(r, 300)); const on = !!fix; document.querySelector("#fixStop").click(); return { on, after: !!fix, start: !$("#startBtn").hidden }; });
  check("10. Stop ends a fix", ends.on && !ends.after && ends.start, ends);
  await ctx.close();
} finally {
  if (srv) await srv.close();
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} passed`);
process.exit(bad ? 1 : 0);
