// Run: node demo/test/piece-home.mjs [--url <app base URL>] [--shots <dir>]
// The piece as the home view, end to end: headless Chromium, the real app, scripted violin-like audio as its microphone.
//  1. With no piece the app opens as before; My piece says how to add one; the search opens IMSLP with the words typed.
//  2. A MusicXML file becomes passages, on the device; My piece opens on the first one.
//  3. A session: play the passage, the one spot, play it again; each step ticks off, then the way on is offered.
//  4. The piece survives a reload, and deleting it deletes its drills.
//  5. A first piece that arrives with a sync (Claude's add_piece) becomes the home view.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-piece-"));
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };

// A made-up tune: 8 bars of 4/4 in D major, half notes
const TUNE = ["A4 B4", "C#5 D5", "C#5 B4", "A4 B4", "D5 C#5", "B4 A4", "B4 C#5", "D5 A4"];
const xml = `<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Test Tune</work-title></work><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">${
  TUNE.map((b, i) => `<measure number="${i + 1}">${i ? "" : "<attributes><divisions>1</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"}${b.split(" ").map((n) => `<note><pitch><step>${n[0]}</step>${n.includes("#") ? "<alter>1</alter>" : ""}<octave>${n.slice(-1)}</octave></pitch><duration>2</duration></note>`).join("")}</measure>`).join("")}</part></score-partwise>`;
const file = path.join(tmp, "tune.musicxml");
fs.writeFileSync(file, xml);
const wav = path.join(tmp, "a.wav");
writeWav(wav, renderGlides([{ midi: 69, cents: 0, sec: 1 }]));

let srv = null;
const browser = await chromium.launch({ args: mic.chromiumArgs("inject") });
const watch = (page) => page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
const shot = async (page, name, sel) => { if (SHOTS) await (sel ? page.locator(sel) : page).screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
try {
  if (!BASE) srv = await serveStatic(ROOT);
  const home = `${BASE || srv.url.replace(/\/$/, "")}/index.html`;
  console.log(`Testing ${BASE || "this checkout"}`);
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
  await mic.attach(ctx, "inject", wav);
  await ctx.route("https://imslp.org/**", (r) => r.fulfill({ contentType: "text/html", body: "ok" }));
  const page = await ctx.newPage(); watch(page);
  await page.goto(home);
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  check("1. no piece: opens as before", await page.evaluate(() => DB.settings.view !== "piece" && $("#workCard").hidden && !$("#nextUp").hidden));
  await page.click('#viewSeg [data-v="piece"]');
  check("1. My piece says how to add one", /No piece yet/i.test(await page.locator("#workCard").innerText()) && await page.locator("#nextUp").isHidden());
  await page.click('#workCard [data-w="add"]');
  await page.fill("#findText", "Küchler Concertino");
  const [pop] = await Promise.all([ctx.waitForEvent("page"), page.click("#findForm button")]);
  await pop.waitForLoadState();
  const u = new URL(pop.url());
  check("1. the search opens IMSLP with those words", u.hostname === "imslp.org" && u.searchParams.get("search") === "Küchler Concertino", pop.url());
  await pop.close();

  await page.setInputFiles("#scoreFile", { name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
  await page.waitForFunction(() => $("#workMsg").innerText);
  check("2. a PDF: says to give it to Claude", /Attach the PDF/.test(await page.locator("#workMsg").innerText()));
  await page.setInputFiles("#scoreFile", file);
  await page.waitForSelector("#scoreGo");
  await shot(page, "1-score", "#worksCard");
  await page.click("#scoreGo");
  const made = await page.evaluate(() => ({ msg: $("#workMsg").innerText, w: DB.works, n: DB.custom.length }));
  check("2. two passages of four bars, on the device", /Added “Test Tune”: 2 passages/.test(made.msg) && made.n === 2 && made.w[0].passages.map((p) => p.bars).join() === "1–4,5–8", made);
  await page.click("#workGo");
  const first = await page.evaluate(() => ({ view: DB.settings.view, sel: DB.selected, card: $("#workCard").innerText, info: $("#workInfo").innerText, list: $("#exList").innerText, next: $("#nextUp").hidden }));
  check("2. home: the first passage, then the map, and no scales", first.view === "piece" && /Bars 1–4/i.test(first.card) && /0 of 2 passages clean/.test(first.info) && /new/.test(first.list) && !/Scale/i.test(first.list) && first.next, first);
  await shot(page, "2-home");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "2-home-phone");
  check("2. on a phone the session comes before the music", await page.evaluate(() => $("#workCard").getBoundingClientRect().top < $("#startBtn").getBoundingClientRect().top && $("#startBtn").getBoundingClientRect().top < $("#exList").getBoundingClientRect().top));
  check("2. nothing runs off a phone's screen", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), await page.evaluate(() => document.documentElement.scrollWidth));
  await page.setViewportSize({ width: 1180, height: 820 });

  // Steps are worked out from the day's runs, so give it runs as endRun records them
  const step = () => page.evaluate(() => { renderAll(); const on = document.querySelector("#workCard .tstep.on .tl"); return { done: document.querySelectorAll("#workCard .tstep.done").length, on: on && on.innerText, onward: !!document.querySelector('#workCard [data-w="next"]') }; });
  const ran = (score) => page.evaluate((s) => { DB.sessions.unshift({ t: Date.now(), cfg: "custom", ex: DB.selected, tier: DB.settings.tier, mode: "tempo", bpm: 60, score: s }); }, score);
  let s = await step();
  check("3. starts with the passage", s.done === 0 && /Play the passage/.test(s.on), s);
  await page.click('#workCard [data-w="play"] >> nth=0');
  await page.waitForFunction(() => !!run, null, { timeout: 10000 });
  check("3. Start plays it", await page.evaluate(() => run && exById(DB.selected).name.includes("bars 1–4")));
  await page.evaluate(() => stopRun());
  await ran(0.6); s = await step();
  check("3. then one spot", s.done === 1 && /slower/i.test(s.on), s);
  await page.evaluate(() => { const n = exById(DB.selected).notes.find((x) => x.finger === "1"); DB.notes[n.key] = { n: 8, recent: [24, 26, 22, 25, 24, 27, 23, 25], wrong: 0 }; });
  await page.evaluate(() => { // the results of a real run lead to the step, not to another lap
    const ex = exById(DB.selected), seq = ex.notes.filter((n) => !n.rest), save_ = JSON.stringify(DB);
    window.results = null;
    try { showResults({ r: { ex, seq, tier: 1, tol: 25, mode: "flow", t0: performance.now(), xp: 0, maxCombo: 0, st: {} }, res: seq.map((item) => ({ item, cents: 3, ok: true, wrong: null, fix: null, tries: 1 })), score: 1, passed: true, medal: null, okN: seq.length, avgAbs: 3, path: null }); } finally { window.results = $("#resultsBox .mbtns") ? $("#resultsBox .mbtns").innerText : $("#resultsBox").innerText; $("#results").hidden = true; DB = JSON.parse(save_); applyConfig(); renderAll(); }
  });
  check("3. the results lead to the spot", /Next: Fix B/.test(await page.evaluate(() => window.results)), await page.evaluate(() => window.results));
  s = await step();
  check("3. the note that keeps landing off is the spot", /Fix B/.test(s.on), s);
  await page.click('#workCard [data-w="spot"]');
  await page.waitForFunction(() => !!fix, null, { timeout: 5000 });
  await page.evaluate(() => { const target = fix.target; stopFix(); const f = (key) => ({ t: Date.now(), key, note: "B4", string: "A", finger: "1", pos: 1, kind: "note", tol: 15, set: 3, watchAvg: 24, clean: 3, misses: 0, done: true, reps: [{ c: 4, ok: true }] }); DB.fixes.unshift(f("55G")); renderAll(); window.other = document.querySelectorAll("#workCard .tstep.done").length; DB.fixes.unshift(f(target.key)); });
  check("3. a fix of a note from elsewhere doesn't count", await page.evaluate(() => window.other === 1));
  s = await step();
  check("3. then the passage again", s.done === 2 && /again/.test(s.on), s);
  await page.waitForTimeout(5); await ran(0.8); s = await step();
  check("3. done: stop here or go on", s.done === 3 && s.onward, s);
  await shot(page, "3-done", "#workCard");
  await page.click('#workInfo [data-w="record"]');
  check("3. Record a run-through fills in the piece", await page.evaluate(() => $("#pcTitle").value === "Test Tune" && pcS().key === "D|major" && $("#tab-piece").classList.contains("active")), await page.evaluate(() => [$("#pcTitle").value, pcS().key]));

  await page.evaluate(() => save()); await page.reload();
  await page.waitForFunction(() => typeof DB === "object" && typeof startRun === "function");
  check("4. still home after a reload", await page.evaluate(() => DB.settings.view === "piece" && /Bars 1–4/i.test($("#workCard").innerText)));
  for (const v of ["path", "free", "piece"]) await page.click(`#viewSeg [data-v="${v}"]`);
  check("4. the other views come and go", await page.evaluate(() => /Bars 1–4/i.test($("#workCard").innerText) && $("#freeCfg").hidden));
  await page.evaluate(() => importDrills(JSON.stringify({ title: "Mine", notes: [{ note: "A4", string: "A", finger: 0 }, { note: "B4", string: "A", finger: 1, position: 1 }] })));
  page.once("dialog", (d) => d.accept());
  await page.click('.tabs button[data-tab="drills"]');
  await page.click('#workList [data-act="del"]');
  const gone = await page.evaluate(() => ({ works: DB.works.length, custom: DB.custom.map((c) => c.title), sel: !!exById(DB.selected) }));
  check("4. deleting takes its drills, not others", gone.works === 0 && gone.custom.join() === "Mine" && gone.sel, gone);
  await ctx.close();

  if (!BASE) {
    const c2 = await browser.newContext(), p2 = await c2.newPage(); watch(p2);
    const jwt = `x.${Buffer.from(JSON.stringify({ sub: "t", exp: 4e9 })).toString("base64url")}.x`, json = (v) => ({ contentType: "application/json", body: JSON.stringify(v) });
    const drill = { format: "fingerboard-coach/drill@1", title: "Claude 1", notes: [{ note: "A4", string: "A", finger: 0 }, { note: "B4", string: "A", finger: 1, position: 1 }] };
    await p2.addInitScript((t) => localStorage.setItem("fingerboard-coach.auth", JSON.stringify({ access: t, id: t, exp: 4e9 })), jwt);
    await p2.route("**/runtime-config.json", (r) => r.fulfill(json({ oidcAuthority: "https://id.test", oidcClientId: "x", oidcRedirectUri: "x" })));
    await p2.route("**/api/rpc/get_state", (r) => r.fulfill(json({ doc: { custom: [drill], customMeta: {}, works: [{ id: 7, title: "From Claude", passages: [{ id: "a", title: "Opening", drills: ["Claude 1"] }], added: 7, updated: 7 }] }, version: 3 })));
    await p2.route("**/api/rpc/put_state", (r) => r.fulfill(json({ status: "ok", version: 4 })));
    await p2.goto(home);
    await p2.waitForFunction(() => DB.works.length === 1, null, { timeout: 10000 });
    check("5. Claude's piece is home on the next sync", await p2.evaluate(() => DB.settings.view === "piece" && DB.selected === "c-claude-1" && /Opening/i.test($("#workCard").innerText)), await p2.evaluate(() => [DB.settings.view, DB.selected, $("#workCard").innerText]));
    await c2.close();
  }
} finally {
  await browser.close();
  if (srv) await srv.close();
}
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
