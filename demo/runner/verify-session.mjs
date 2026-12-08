// The verification tool's session: one background process that starts the app through its demo kit, holds one
// browser page on it, and does what verify.mjs's subcommands ask over a loopback connection. Started by
// `verify.mjs start`, never by hand. App-agnostic: everything about the app comes from the kit. Design: demo/VERIFY.md.
//
//   node verify-session.mjs '<json: { name, dir, outDir, kitDir, query, viewport, maxMinutes, headed, mic, steadyFrames }>'
//
// It writes <dir>/session.json when it is ready (or why it could not start), keeps <dir>/actions.jsonl (every
// subcommand with its time and result), and removes session.json when it stops. It stops on `stop`, on SIGTERM,
// and by itself when its time is up.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { launch, inUse } from "./browser.mjs";
import * as mic from "./fake-mic.mjs";
import { OVERLAY } from "./record.mjs";
import { capture, encode } from "./verify-video.mjs";
import { COMMANDS, VerifyError, TOOL } from "./verify-commands.mjs";

const opts = JSON.parse(process.argv[2]);
const sessionFile = path.join(opts.dir, "session.json");
const actionsFile = path.join(opts.dir, "actions.jsonl");
const started = Date.now();
const t = (ms = Date.now()) => +((ms - started) / 1000).toFixed(2);
const rel = (f) => path.relative(process.cwd(), f) || ".";
const short = (s, n = 80) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const within = (p, seconds, onLate) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(onLate()), seconds * 1000); })]).finally(() => clearTimeout(timer)); };
const writeJson = (file, value, mode = 0o644) => { fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n", { mode }); fs.renameSync(file + ".tmp", file); };

let browser, kit, srv, context, page, liveMic = null, server, stopping = false;
const messages = [];          // the page's console and errors: { t, type, text }
const clips = new Map();      // scripted audio: id → { file, start, end, seconds, timeline } (times in ms since the epoch)
const actions = [];           // what was asked, for a recording's report
let recording = null;         // { cap, startedMs, maxSeconds, timer, n }
let counter = 0, caption = "", captionAt = "bottom";
// The page must stay in the app (demo/VERIFY.md, "What it will not do"). These are the origins that are the app:
// its own, and any the kit names as part of it (a stand-in sign-in service on another loopback port).
const appOrigins = new Set();
const originOf = (url) => { try { const u = new URL(url); return u.protocol === "blob:" ? new URL(u.pathname).origin : u.origin; } catch (e) { return null; } };
const inApp = (url) => appOrigins.has(originOf(url));
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
// What still works when the page is somewhere else: finding out, and getting back
const WORKS_OUTSIDE = new Set(["status", "console", "probes", "reset", "goto", "stop", "record stop", "audio stop", "clean"]);
let leftFor = null;           // where the page had gone when it was taken off another site
// The recorder's caption (record.mjs OVERLAY) lies over the bottom of the page; here it can lie over the top instead
const showCaption = () => page.evaluate(([c, at]) => {
  if (!window.__demoCaption) return;
  window.__demoCaption(c);
  const el = document.getElementById("__demoCap");
  if (el) { el.style.top = at === "top" ? "10px" : "auto"; el.style.bottom = at === "top" ? "auto" : "14px"; }
}, [caption, captionAt]);

// (the page reports a clip's start before `audio play` has its id, so either side may make the entry)
function clipFor(id) {
  if (!clips.has(id)) { const c = { file: null, start: null, end: null, seconds: 0, timeline: [] }; c.done = new Promise((yes) => { c.finish = yes; }); clips.set(id, c); }
  return clips.get(id);
}
const probes = () => (kit.verify && kit.verify.probes) || {};
function expression(text) {
  if (!text.startsWith("@")) return text;
  const p = probes()[text.slice(1)];
  if (!p) throw new VerifyError("usage", `The kit has no probe "${text}".`, `${TOOL} probes lists them: ${Object.keys(probes()).map((k) => "@" + k).join(", ") || "(this kit has none)"}.`);
  return p.expr;
}
const outFile = (given, kind, ext) => {
  if (given) return path.resolve(given);
  fs.mkdirSync(opts.outDir, { recursive: true });
  let f; do f = path.join(opts.outDir, `${kind}-${++counter}.${ext}`); while (fs.existsSync(f));
  return f;
};

async function locate(selector, timeout) {
  const all = page.locator(selector);
  const el = all.first();
  try { await el.waitFor({ state: "attached", timeout: timeout * 1000 }); }
  catch (e) {
    if (/Timeout/.test(e.message)) throw new VerifyError("not-found", `Nothing on the page matches ${JSON.stringify(selector)} (waited ${timeout} s).`,
      `Check the selector against what is on screen (${TOOL} read, ${TOOL} screenshot). If it appears later, wait for it: ${TOOL} wait --selector. The page is ${page.url()}.`);
    throw new VerifyError("usage", `${JSON.stringify(selector)} is not a selector the browser understands: ${short(e.message.split("\n")[0], 160)}`, `Use a CSS selector, or text="…", or role=button[name="…"].`);
  }
  return { el, matches: await all.count() };
}
const actionError = (e, what, timeout) => /Timeout/.test(e.message)
  ? new VerifyError("timeout", `Could not ${what} in ${timeout} s: ${short(e.message.split("\n").find((l) => /waiting|intercept|not visible|not enabled|not stable|disabled/i.test(l)) || "the element was not ready", 200)}.`,
    `See what covers or disables it: ${TOOL} screenshot. A hidden element can be shown first (${TOOL} scroll, or the click that opens it).`)
  : e;

const HANDLERS = {
  async status() {
    const m = liveMic ? await liveMic.state(page).catch(() => null) : null;
    const watches = await page.evaluate(() => Object.entries(window.__demoWatch || {}).filter(([, w]) => !w.stop).map(([k]) => k)).catch(() => []);
    const title = await page.title().catch(() => "");
    const left = +((opts.maxMinutes * 60000 - (Date.now() - started)) / 60000).toFixed(1);
    const errs = messages.filter((x) => x.type === "pageerror").length;
    return { url: srv.url, page: page.url(), title, app: kit.app, minutesLeft: left, mic: liveMic ? (m || { open: false, opens: 0, playing: [], queued: [] }) : null,
      recording: recording ? { seconds: +((Date.now() - recording.startedMs) / 1000).toFixed(1), maxSeconds: recording.maxSeconds } : null, watches, pageErrors: errs,
      consoleErrors: messages.filter((x) => x.type === "error").length, inApp: inApp(page.url()), blocked: messages.filter((x) => x.type === "blocked").length,
      say: `session "${opts.name}" (${kit.app}) on ${page.url()}${inApp(page.url()) ? "" : " (NOT in the app: reset or goto <path>)"}; ${left} min left; microphone ${!liveMic ? "not scripted" : m && m.open ? `open${m.playing.length ? ", playing" : ""}` : `closed${m && m.queued.length ? ", audio queued" : ""}`}; ${recording ? "recording" : "not recording"}; ${errs} uncaught page error${errs === 1 ? "" : "s"}` };
  },

  async goto({ path: where }, o, { timeout }) {
    const url = new URL(where, srv.url);
    if (!inApp(url.href)) throw new VerifyError("outside-app", `${url.origin} is not the app this session started (${new URL(srv.url).origin}).`,
      "This tool only drives the app it started from this checkout. Give a path, like /index.html?sim.");
    await page.goto(url.href, { timeout: timeout * 1000 });
    return { page: page.url(), say: `opened ${page.url()}` };
  },
  async reset(a, o, { timeout }) {
    caption = "";
    await page.goto(srv.loadUrl(o.query ?? opts.query ?? ""), { timeout: timeout * 1000 });
    if (kit.ready) await kit.ready(page);
    return { page: page.url(), say: `sample data loaded again; on ${page.url()}` };
  },
  async click({ selector }, o, { timeout }) {
    const { el, matches } = await locate(selector, timeout);
    const text = short(await el.evaluate((e) => e.innerText || e.value || e.getAttribute("aria-label") || ""));
    const times = Math.max(1, Math.round(o.times || 1));
    try {
      for (let i = 0; i < times; i++) {
        await el.scrollIntoViewIfNeeded({ timeout: timeout * 1000 });
        if (!o["no-ring"] && (recording || o.ring)) {
          const b = await el.boundingBox();
          if (b) await page.evaluate(([x, y]) => window.__demoTap && window.__demoTap(x, y), [b.x + b.width / 2, b.y + b.height / 2]);
          await page.waitForTimeout(250);
        }
        await el.click({ timeout: timeout * 1000 });
      }
    } catch (e) { throw actionError(e, `click ${JSON.stringify(selector)}`, timeout); }
    return { selector, text, matches, times, say: `clicked ${selector}${text ? ` ("${text}")` : ""}${times > 1 ? ` ${times} times` : ""}${matches > 1 ? ` (the first of ${matches} matches)` : ""}` };
  },
  async type({ selector, text }, o, { timeout }) {
    const { el } = await locate(selector, timeout);
    try {
      if (o.keys || o.append) { if (!o.append) await el.fill("", { timeout: timeout * 1000 }); else await el.press("End", { timeout: timeout * 1000 }); await el.pressSequentially(text, { timeout: timeout * 1000 }); }
      else await el.fill(text, { timeout: timeout * 1000 });
    } catch (e) {
      if (/not an <input>|cannot be filled|not editable/i.test(e.message)) throw new VerifyError("not-editable", `${JSON.stringify(selector)} is not a field that can be typed into.`, `Click it and use ${TOOL} press for keys, or pick the input inside it.`);
      throw actionError(e, `type into ${JSON.stringify(selector)}`, timeout);
    }
    const value = await el.evaluate((e) => ("value" in e ? e.value : e.innerText));
    return { selector, value, say: `typed into ${selector}; it now reads "${short(value)}"` };
  },
  async press({ key }, o, { timeout }) {
    try {
      if (o.selector) { const { el } = await locate(o.selector, timeout); await el.press(key, { timeout: timeout * 1000 }); }
      else await page.keyboard.press(key);
    } catch (e) {
      if (/Unknown key/.test(e.message)) throw new VerifyError("usage", `"${key}" is not a key name.`, "Use names like Enter, Escape, ArrowLeft, a, Shift+Tab, Control+a.");
      throw actionError(e, `press ${key}`, timeout);
    }
    return { key, say: `pressed ${key}` };
  },
  async select({ selector, option }, o, { timeout }) {
    const { el } = await locate(selector, timeout);
    let value;
    try { [value] = await el.selectOption(option, { timeout: Math.min(timeout, 3) * 1000 }).catch(() => el.selectOption({ label: option }, { timeout: Math.min(timeout, 3) * 1000 })); }
    catch (e) {
      const have = await el.evaluate((e) => [...(e.options || [])].map((x) => x.value || x.label)).catch(() => []);
      throw new VerifyError("not-found", `${JSON.stringify(selector)} has no option "${option}".`, have.length ? `Its options: ${have.join(", ")}.` : "Is it a <select>? Other controls take click.");
    }
    return { selector, value, say: `chose "${value}" in ${selector}` };
  },
  async scroll({ selector }, o, { timeout }) {
    const { el } = await locate(selector, timeout);
    if (o.block && !["start", "center", "end", "nearest"].includes(o.block)) throw new VerifyError("usage", `--block is start, center or end, not "${o.block}".`, `${TOOL} scroll --help`);
    const scrollY = await el.evaluate((e, [block, offset]) => { e.scrollIntoView({ block }); if (offset) window.scrollBy(0, -offset); return Math.round(window.scrollY); }, [o.block || "start", o.offset || 0]);
    return { selector, scrollY, say: `scrolled to ${selector}` };
  },
  async wait(a, o, { timeout }) {
    const given = ["for", "selector", "text", "ms"].filter((k) => o[k] !== undefined);
    if (given.length !== 1) throw new VerifyError("usage", `wait needs exactly one of --for, --selector, --text, --ms${given.length ? ` (got ${given.map((g) => "--" + g).join(" and ")})` : ""}.`, `${TOOL} wait --help`);
    const t0 = Date.now();
    const waited = () => +((Date.now() - t0) / 1000).toFixed(2);
    let value;
    try {
      if (o.ms !== undefined) await page.waitForTimeout(o.ms);
      else if (o.for) value = await (await page.waitForFunction(expression(o.for), null, { timeout: timeout * 1000, polling: 30 })).jsonValue().catch(() => true);
      else if (o.selector) await page.locator(o.selector).first().waitFor({ state: o.state || "visible", timeout: timeout * 1000 });
      else await page.getByText(o.text).first().waitFor({ state: "visible", timeout: timeout * 1000 });
    } catch (e) {
      if (!/Timeout/.test(e.message)) throw e;
      let now = "";
      if (o.for) now = await page.evaluate(expression(o.for)).then((v) => `It is now ${short(JSON.stringify(v), 120)}.`, (err) => `Evaluating it fails: ${short(err.message.split("\n")[0], 120)}.`);
      throw new VerifyError("timeout", `${o.for ? `"${short(o.for, 60)}" did not become true` : o.selector ? `${JSON.stringify(o.selector)} did not become ${o.state || "visible"}` : `"${o.text}" did not appear`} in ${timeout} s. ${now}`.trim(),
        `Give it longer with --timeout, or look at the page: ${TOOL} screenshot, ${TOOL} read.`);
    }
    return { waited: waited(), ...(value !== undefined ? { value } : {}), say: `waited ${waited()} s` };
  },

  async read({ selector = "body" }, o, { timeout }) {
    const { el, matches } = await locate(selector, timeout);
    const one = (e) => (o.attr ? e.getAttribute(o.attr) : o.html ? e.evaluate((x) => x.outerHTML) : e.evaluate((x) => x.innerText ?? x.textContent ?? ""));
    if (o.all) {
      const texts = await Promise.all((await page.locator(selector).all()).map(one));
      return { selector, matches, texts, say: texts.map((x) => String(x ?? "")).join("\n") };
    }
    const text = await one(el), visible = await el.isVisible();
    return { selector, text, visible, matches, say: `${text ?? ""}${visible ? "" : `${text ? "\n" : ""}(${selector} is on the page but not visible)`}` };
  },
  async eval({ expression: text }) {
    const expr = expression(text);
    let value;
    try { value = await page.evaluate(expr); }
    catch (e) { throw new VerifyError("page-threw", `The page threw: ${short(e.message.replace(/^page\.evaluate: /, "").split("\n")[0], 300)}`, `Check the expression; ${TOOL} probes lists what the kit can read by name.`); }
    return { value: value === undefined ? null : value, say: typeof value === "string" ? value : JSON.stringify(value === undefined ? null : value, null, 2) };
  },
  async probes() {
    const list = Object.entries(probes()).map(([name, p]) => ({ name: "@" + name, about: p.about }));
    return { probes: list, say: list.length ? list.map((p) => `${p.name.padEnd(12)} ${p.about}`).join("\n") : "This kit defines no probes (kit.verify.probes)." };
  },
  async "watch start"({ expression: text }, o) {
    const name = o.name || "watch", expr = expression(text), when = o.when ? expression(o.when) : null;
    try {
      await page.evaluate(({ name, expr, when }) => {
        const all = (window.__demoWatch = window.__demoWatch || {});
        if (all[name]) all[name].stop = true;
        const read = (0, eval)(`(() => (${expr}\n))`), keep = when ? (0, eval)(`(() => (${when}\n))`) : null;
        const w = (all[name] = { rows: [], frames: 0, dropped: 0, stop: false });
        let last = null;
        const tick = () => {
          if (w.stop) return;
          w.frames++;
          let s;
          try { s = !keep || keep() ? JSON.stringify({ value: read() ?? null }) : null; } catch (e) { s = JSON.stringify({ error: String(e && e.message || e) }); }
          if (s !== null && s === last) w.rows[w.rows.length - 1].frames++;
          else if (s !== null) { if (w.rows.length < 20000) w.rows.push({ at: performance.timeOrigin + performance.now(), frames: 1, ...JSON.parse(s) }); else w.dropped++; }
          last = s;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, { name, expr, when });
    } catch (e) { throw new VerifyError("page-threw", `The expression does not parse: ${short(e.message.replace(/^page\.evaluate: /, "").split("\n")[0], 200)}`, "It must be one JavaScript expression, or @probe."); }
    return { name, say: `watching ${short(text, 60)} on every frame as "${name}"` };
  },
  async "watch read"(a, o) { return watchRows(o.name || "watch", false); },
  async "watch stop"(a, o) { return watchRows(o.name || "watch", true); },
  async console(a, o) {
    const list = messages.filter((x) => !o.errors || x.type === "pageerror" || x.type === "error").map(({ ms, ...x }) => x);
    const out = { messages: list, say: list.length ? list.map((x) => `${String(x.t).padStart(7)} s  ${x.type}: ${x.text}`).join("\n") : o.errors ? "no page errors" : "no console messages" };
    if (o.clear) messages.length = 0;
    return out;
  },

  async "audio play"(a, o, { timeout }) {
    if (!liveMic) throw new VerifyError("no-audio", "This session was started with --no-mic.", `Start one without it: ${TOOL} stop, then ${TOOL} start.`);
    const given = ["file", "notes", "passage"].filter((k) => o[k] !== undefined);
    if (given.length !== 1) throw new VerifyError("usage", `audio play needs exactly one of --file, --notes, --passage${given.length ? ` (got ${given.map((g) => "--" + g).join(" and ")})` : ""}.`, `${TOOL} audio play --help`);
    let file, timeline = [];
    const leadIn = o["lead-in"] ?? 0.3;
    if (o.file) {
      file = path.resolve(o.file);
      if (!fs.existsSync(file)) throw new VerifyError("not-found", `There is no file ${o.file}.`, "Give a WAV file, or use --notes if the kit has scripted audio.");
    } else {
      if (!kit.verify || !kit.verify.audio) throw new VerifyError("no-audio", `The ${kit.app} kit has no scripted audio (kit.verify.audio), so it cannot make audio from --${given[0]}.`, "Play a WAV file with --file instead.");
      let passage;
      if (o.passage) {
        try { passage = JSON.parse(o.passage.startsWith("@") ? fs.readFileSync(o.passage.slice(1), "utf8") : o.passage); }
        catch (e) { throw new VerifyError("usage", `--passage is not JSON${o.passage.startsWith("@") ? " (or the file cannot be read)" : ""}: ${e.message}`, `${TOOL} audio play --help shows the format.`); }
      }
      fs.mkdirSync(path.join(opts.dir, "audio"), { recursive: true });
      file = path.join(opts.dir, "audio", `${Date.now()}-${crypto.randomBytes(3).toString("hex")}.wav`);
      try { ({ timeline = [] } = await kit.verify.audio({ notes: o.notes, passage, leadIn, file })); }
      catch (e) { throw new VerifyError("usage", `The kit could not make that audio: ${e.message}`, `${TOOL} audio play --help shows the kit's notation.`); }
    }
    let res;
    try { res = await liveMic.play(page, file); }
    catch (e) { throw new VerifyError("no-audio", short(e.message.replace(/^page\.evaluate: /, "").split("\n")[0], 300), "A WAV file must be 16-bit PCM; the page must be the app (not about:blank)."); }
    const clip = Object.assign(clipFor(res.id), { file, seconds: +res.seconds.toFixed(2), timeline });
    if (!res.queued) await within(new Promise((yes) => { const iv = setInterval(() => { if (clip.start) { clearInterval(iv); yes(); } }, 5); }), 5, () => new Error("the audio did not start")).catch(() => {});
    if (o.wait) {
      if (res.queued) throw new VerifyError("usage", "The audio is queued until the page opens its microphone, so --wait would wait for ever.", "Open the microphone first (the click that starts listening), then play with --wait; or drop --wait.");
      await within(clip.done, timeout, () => new VerifyError("timeout", `The audio (${clip.seconds} s) was still playing after ${timeout} s.`, "Give --timeout more than its length."));
    }
    const at = clip.start ? t(clip.start) : null;
    return { id: res.id, queued: res.queued, seconds: clip.seconds, ...(at !== null ? { startsAt: at } : {}), timeline: timeline.map((n) => ({ ...n, t: at !== null ? +(at + n.t).toFixed(2) : n.t })),
      say: `${res.queued ? "queued until the page opens the microphone" : o.wait ? "played" : "playing"}: ${clip.seconds} s${timeline.length ? `, ${timeline.filter((n) => !n.rest).length} notes` : ""}` };
  },
  async "audio stop"() {
    const stopped = liveMic ? await liveMic.stop(page) : 0;
    return { stopped, say: stopped ? `stopped ${stopped} clip${stopped > 1 ? "s" : ""}` : "nothing was playing or queued" };
  },

  async screenshot(a, o, { timeout }) {
    const file = outFile(o.out, "shot", "png");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const buf = o.selector ? await (await locate(o.selector, timeout)).el.screenshot({ path: file, timeout: timeout * 1000 }).catch((e) => { throw actionError(e, `take a picture of ${JSON.stringify(o.selector)}`, timeout); })
      : await page.screenshot({ path: file, fullPage: !!o["full-page"] });
    return { file: rel(file), width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length, say: `${rel(file)} (${buf.readUInt32BE(16)}×${buf.readUInt32BE(20)})` };
  },
  async "record start"(a, o) {
    if (recording) throw new VerifyError("already-recording", `A recording has been running for ${((Date.now() - recording.startedMs) / 1000).toFixed(0)} s.`, `End it first: ${TOOL} record stop.`);
    const maxSeconds = Math.min(600, Math.max(1, o["max-seconds"] ?? 120));
    let cap;
    try { cap = await capture(page, path.join(opts.dir, "frames")); }
    catch (e) { throw new VerifyError("environment", `Recording could not start: ${e.message}.`, `${TOOL} doctor checks the screen capture.`); }
    recording = { cap, startedMs: Date.now(), maxSeconds, first: actions.length };
    recording.timer = setTimeout(() => { finishRecording({}).then((r) => log({ command: "record stop", auto: `after ${maxSeconds} s`, result: r }), (e) => log({ command: "record stop", auto: true, error: e.message })); }, maxSeconds * 1000);
    return { recording: true, maxSeconds, say: `recording (ends by itself after ${maxSeconds} s)` };
  },
  async "record stop"(a, o) {
    if (!recording) {
      const last = [...actions].reverse().find((x) => x.command === "record stop" && x.auto);
      throw new VerifyError("not-recording", last ? `The recording already ended by itself (${last.auto}): ${last.result ? last.result.file : last.error}.` : "No recording is running.", last ? "Use that file, or record again with a larger --max-seconds." : `Start one: ${TOOL} record start.`);
    }
    return finishRecording(o);
  },
  async caption({ text }, o) {
    if (!o.clear && !text) throw new VerifyError("usage", "caption needs a text, or --clear.", `${TOOL} caption --help`);
    if (o.at && !["top", "bottom"].includes(o.at)) throw new VerifyError("usage", `--at is top or bottom, not "${o.at}".`, `${TOOL} caption --help`);
    caption = o.clear ? "" : text;
    captionAt = o.clear ? "bottom" : o.at || "bottom";
    await showCaption();
    return { caption, at: captionAt, say: caption ? `caption (${captionAt}): ${caption}` : "caption removed" };
  },
  async stop() { setTimeout(() => shutdown("stop"), 20); return { stopping: true, say: "stopping" }; },
};

async function watchRows(name, stop) {
  const w = await page.evaluate(([name, stop]) => { const w = (window.__demoWatch || {})[name]; if (!w) return null; if (stop) w.stop = true; return { rows: w.rows, frames: w.frames, dropped: w.dropped }; }, [name, stop]);
  if (!w) throw new VerifyError("not-found", `No watch "${name}" is running on this page.`, `Start it with ${TOOL} watch start <expression>${name === "watch" ? "" : ` --name ${name}`}. A watch ends when the page reloads.`);
  const rows = w.rows.map(({ at, ...r }) => ({ t: t(at), ...r }));
  return { name, rows, frames: w.frames, dropped: w.dropped,
    say: `${rows.map((r) => `${String(r.t).padStart(7)} s  ${String(r.frames).padStart(4)} frames  ${"error" in r ? `error: ${r.error}` : JSON.stringify(r.value)}`).join("\n")}${rows.length ? "\n" : ""}${w.frames} frames, ${rows.length} changes${w.dropped ? `, ${w.dropped} more not kept` : ""}${stop ? "; stopped" : ""}` };
}

async function finishRecording(o) {
  const rec = recording;
  recording = null;
  clearTimeout(rec.timer);
  const cap = await rec.cap.stop();
  const file = outFile(o.out, "video", "mp4");
  const heard = o["no-audio"] ? [] : [...clips.values()].filter((c) => c.start && c.file).map((c) => ({ file: c.file, start: c.start / 1000, end: c.cut ? c.end / 1000 : null, seconds: c.seconds }));
  let made;
  try { made = await encode({ capture: cap, clips: heard, out: file, workDir: opts.dir }); }
  catch (e) { throw new VerifyError("environment", `The video could not be made: ${e.message}`, `${TOOL} doctor checks ffmpeg. The captured frames are in ${rel(path.join(opts.dir, "frames"))}.`); }
  fs.rmSync(path.join(opts.dir, "frames"), { recursive: true, force: true });
  const startMs = cap.start * 1000, sec = (ms) => +((ms - startMs) / 1000).toFixed(2);
  const report = file.replace(/\.mp4$/i, "") + ".json";
  writeJson(report, {
    video: path.basename(file), recorded: new Date(startMs).toISOString(), seconds: made.seconds, width: made.width, height: made.height, frames: made.frames,
    app: kit.app, session: opts.name, viewport: opts.viewport, browser: { playwright: inUse().version, chromium: browser.version() }, // (no paths of this machine: a report may be published)
    audio: [...clips.values()].filter((c) => c.start && c.start < cap.end * 1000 && (!c.end || c.end > startMs)).map((c) => ({ at: sec(c.start), seconds: c.seconds, onSoundTrack: !o["no-audio"], notes: c.timeline.map((n) => ({ ...n, t: +(sec(c.start) + n.t).toFixed(2) })) })),
    actions: actions.slice(rec.first).filter((x) => x.ms >= startMs - 50 && x.command !== "record start").map((x) => ({ at: sec(x.ms), command: x.command, ...(x.args ? { args: x.args } : {}), ...(x.error ? { error: x.error } : {}) })),
    pageErrors: messages.filter((x) => (x.type === "pageerror" || x.type === "error") && x.ms >= startMs).map((x) => ({ at: sec(x.ms), text: x.text })),
  });
  return { file: rel(file), report: rel(report), seconds: made.seconds, width: made.width, height: made.height, frames: made.frames, bytes: made.bytes, audioClips: made.audioClips,
    say: `${rel(file)}: ${made.seconds} s, ${made.width}×${made.height}, ${(made.bytes / 1e6).toFixed(1)} MB${made.audioClips ? `, with the scripted audio (${made.audioClips} clip${made.audioClips > 1 ? "s" : ""})` : ", no sound"}; what happened in it: ${rel(report)}` };
}

function log(entry) {
  const row = { ms: Date.now(), t: t(), ...entry };
  actions.push(row);
  const { ms, ...keep } = row;
  if (keep.result) { const { say, ...r } = keep.result; keep.result = JSON.parse(JSON.stringify(r, (k, v) => (typeof v === "string" && v.length > 300 ? v.slice(0, 300) + "…" : Array.isArray(v) && v.length > 20 ? [...v.slice(0, 20), `… ${v.length - 20} more`] : v))); }
  fs.appendFileSync(actionsFile, JSON.stringify({ utc: new Date(ms).toISOString(), ...keep }) + "\n");
}

async function handle({ command, args = {}, options = {}, timeout }) {
  const spec = COMMANDS[command], fn = HANDLERS[command];
  if (!spec || !fn) throw new VerifyError("usage", `The session does not know "${command}".`, `${TOOL} --help`);
  const seconds = timeout || spec.timeout || 10;
  const given = { ...args, ...options };
  const blockedBefore = messages.filter((x) => x.type === "blocked").length;
  try {
    if (!WORKS_OUTSIDE.has(command) && !inApp(page.url())) throw new VerifyError("outside-app",
      `The page is not in the app: it is on ${page.url()}${leftFor ? `, after it was taken off ${leftFor}` : ""}. Nothing was done.`,
      `${TOOL} reset loads the app with its sample data again; ${TOOL} goto <path> opens a page of the app and keeps its stored data. ${TOOL} console shows what was blocked.`);
    const result = await within(fn(args, options, { timeout: seconds }), seconds + 5, () => new VerifyError("timeout", `"${command}" did not finish in ${seconds + 5} s.`, `Look at the session: ${TOOL} status. If it is stuck: ${TOOL} stop, then start again.`));
    // A navigation this subcommand set off and the session stopped is part of its result
    if (!["status", "console"].includes(command)) {
      await new Promise((r) => setTimeout(r, 30));
      const blocked = messages.filter((x) => x.type === "blocked").slice(blockedBefore).map((x) => x.text);
      if (blocked.length) { result.blocked = blocked; result.say = `${result.say}\nblocked: ${blocked.join("\nblocked: ")}`; }
    }
    if (!["status", "probes", "console", "watch read"].includes(command)) log({ command, ...(Object.keys(given).length ? { args: given } : {}), result });
    return { ok: true, command, session: opts.name, t: t(), ...result };
  } catch (e) {
    const err = e instanceof VerifyError ? e : /Target (page|closed)|has been closed/.test(e.message)
      ? new VerifyError("no-session", "The page or the browser has gone.", `${TOOL} stop, then ${TOOL} start.`)
      : new VerifyError("failed", short(e.message.split("\n")[0], 300), `Look at the page: ${TOOL} screenshot, ${TOOL} console --errors.`);
    log({ command, ...(Object.keys(given).length ? { args: given } : {}), error: err.message });
    return { ok: false, command, session: opts.name, t: t(), error: { code: err.code, message: err.message, next: err.next } };
  }
}

async function shutdown(why) {
  if (stopping) return;
  stopping = true;
  console.log(`[verify] stopping: ${why}`);
  const kill = setTimeout(() => { console.log("[verify] close took more than 20 s; exiting anyway"); try { fs.rmSync(sessionFile, { force: true }); } catch (e) {} process.exit(1); }, 20000);
  try { if (recording) await finishRecording({}).then((r) => { log({ command: "record stop", auto: `the session stopped (${why})`, result: r }); console.log(`[verify] recording saved: ${r.file}`); }); } catch (e) { console.log(`[verify] the recording could not be saved: ${e.message}`); }
  try { if (server) server.close(); } catch (e) {}
  try { if (context) await context.close(); } catch (e) {}
  try { if (srv) await srv.close(); } catch (e) { console.log(`[verify] the kit's close failed: ${e.message}`); }
  try { if (browser) await browser.close(); } catch (e) {}
  try { fs.rmSync(sessionFile, { force: true }); } catch (e) {}
  clearTimeout(kill);
  process.stdout.write("", () => process.exit(0));
}

try {
  fs.mkdirSync(opts.dir, { recursive: true });
  kit = (await import(pathToFileURL(path.join(opts.kitDir, "kit.mjs")))).default;
  const viewport = opts.viewport || kit.viewport || { width: 390, height: 693 };
  opts.viewport = viewport;
  // The device scale is forced so the screencast is captured at 2× and a phone-sized page is sharp (record.mjs)
  browser = await launch({ headless: !opts.headed, args: ["--force-device-scale-factor=2", ...mic.chromiumArgs("inject")] });
  srv = await kit.start({ browser });
  // Only ever an app on this machine: a kit that hands back another address (a preview, the public app) is refused
  for (const [what, url] of [["the app", srv.url], ...(srv.origins || []).map((u) => ["a part of it (origins)", u])]) {
    let host = null;
    try { host = new URL(url).hostname; } catch (e) {}
    if (!LOOPBACK.includes(host)) throw new Error(`The kit started ${what} at ${url}, which is not this machine. This tool only drives an app running in this session (demo/VERIFY.md).`);
    appOrigins.add(originOf(url));
  }
  context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const note = (type, text) => { messages.push({ ms: Date.now(), t: t(), type, text: short(text, 500) }); if (messages.length > 2000) messages.shift(); };
  // The page stays in the app. A click on a link to another site, a script that sets location, a form posted
  // elsewhere or a new tab would otherwise put the session on that site, and every later subcommand would drive
  // it. So a navigation of a whole page to an address outside the app is stopped before any request is sent,
  // and noted (console, type "blocked"). What the app itself fetches from other hosts (a font, an API, a frame
  // inside its page) is left alone and noted once per host (type "external"): the app must behave as it does
  // for a person, and the subcommands only ever act on the app's own page, never inside such a frame.
  const external = new Set();
  await context.route((url) => /^https?:$/.test(url.protocol) && !appOrigins.has(url.origin), async (route) => {
    const req = route.request();
    // (the first request of a new tab has no frame yet: Playwright throws, and it is a whole page all the same)
    let owner = null, inner = false;
    try { owner = req.frame().page(); inner = req.frame() !== owner.mainFrame(); } catch (e) {}
    if (!req.isNavigationRequest() || inner) {
      const o = new URL(req.url()).origin;
      if (!external.has(o)) { external.add(o); note("external", `the app asked ${o} for something (first: ${req.method()} ${req.url()}); requests like it are let through`); }
      return route.fallback();
    }
    const tab = owner !== page;
    note("blocked", `${req.method()} ${req.url()}: ${tab ? "a new tab for" : "the page was sent to"} another site; stopped before any request, the session stays in the app`);
    await route.abort("aborted").catch(() => {});
  });
  // A tab that was opened for another site is left empty by that; it is closed. (A window the app opens on itself stays.)
  context.on("page", (p) => { if (p === page) return; setTimeout(() => { if (!p.isClosed() && !inApp(p.url())) p.close().catch(() => {}); }, 300); });
  if (opts.mic) liveMic = await mic.attachLive(context, { onEvent: (ev) => {
    if (ev.event === "started") clipFor(ev.id).start = ev.wall;
    if (ev.event === "ended") { const c = clipFor(ev.id); c.end = ev.wall; c.cut = !!ev.stopped; c.finish(); }
  } });
  if (opts.steadyFrames) await mic.steadyFrames(context);
  await context.addInitScript(OVERLAY);
  page = await context.newPage();
  // A request can only be stopped at its first address. If the page still ends up outside the app (the app's own
  // server redirected it there, or the browser put up an error page), it is taken off that page at once; the
  // subcommands then say where it went and how to get back.
  page.on("framenavigated", (f) => {
    if (f !== page.mainFrame() || f.url() === "about:blank" || inApp(f.url())) { if (f === page.mainFrame() && inApp(f.url())) leftFor = null; return; }
    leftFor = f.url();
    note("blocked", `the page had left the app for ${f.url()} (a redirect by the app's server, or a browser error page); it was taken off it`);
    page.goto("about:blank").catch(() => {});
  });
  page.on("pageerror", (e) => note("pageerror", e.message));
  // (a failed request is kept with its address; the console's own "Failed to load resource" line has none)
  page.on("console", (m) => { if (!/^Failed to load resource/.test(m.text())) note(m.type(), m.text()); });
  page.on("response", (r) => { if (r.status() >= 400) note("http", `${r.status()} ${r.request().method()} ${r.url()}`); });
  page.on("requestfailed", (r) => { if (!/ERR_ABORTED/.test((r.failure() || {}).errorText || "")) note("http", `failed ${r.method()} ${r.url()}: ${(r.failure() || {}).errorText || ""}`); });
  page.on("dialog", (d) => { note("dialog", `${d.type()}: ${d.message()} (accepted)`); d.accept().catch(() => {}); });
  page.on("load", () => { if (caption) showCaption().catch(() => {}); });
  await page.goto(srv.loadUrl(opts.query || ""));
  if (kit.ready) await kit.ready(page);

  const token = crypto.randomBytes(24).toString("hex");
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; if (body.length > 5e6) req.destroy(); });
    req.on("end", async () => {
      const send = (code, value) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      if (req.method !== "POST" || req.headers["x-verify-token"] !== token) return send(403, { ok: false, error: { code: "refused", message: "wrong token", next: null } });
      let msg;
      try { msg = JSON.parse(body); } catch (e) { return send(400, { ok: false, error: { code: "usage", message: "not JSON", next: null } }); }
      send(200, await handle(msg));
    });
  });
  await new Promise((yes, no) => { server.once("error", no); server.listen(0, "127.0.0.1", yes); });
  const stopsAt = new Date(started + opts.maxMinutes * 60000).toISOString();
  setTimeout(() => shutdown(`its ${opts.maxMinutes} minutes are up`), opts.maxMinutes * 60000);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => shutdown(sig));
  writeJson(sessionFile, { ready: true, name: opts.name, pid: process.pid, port: server.address().port, token, url: srv.url, app: kit.app, viewport, started: new Date(started).toISOString(), stopsAt,
    browser: { ...inUse(), chromium: browser.version() }, kit: opts.kitDir }, 0o600); // the token is for this user only
  console.log(`[verify] session "${opts.name}" ready: ${srv.url}, stops itself at ${stopsAt}`);
} catch (e) {
  console.log(`[verify] could not start: ${e.stack || e.message}`);
  try { writeJson(sessionFile, { ready: false, pid: process.pid, error: String(e.message || e).split("\n").slice(0, 6).join("\n") }); } catch (e2) {}
  try { if (srv) await srv.close(); } catch (e2) {}
  try { if (browser) await browser.close(); } catch (e2) {}
  process.exit(1);
}
