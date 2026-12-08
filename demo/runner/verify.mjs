#!/usr/bin/env node
// The verification tool: drive the app in this checkout and bring back proof.
//
//   node demo/runner/verify.mjs <subcommand> [arguments] [options]      (--help lists the subcommands)
//
// start / stop keep one browser page on the app, started through its demo kit with the kit's sample data;
// click, type, press, read, eval, watch, audio play, screenshot, record ... each do one thing to that page and
// print what happened (--json for one JSON object). Design and a worked example: demo/VERIFY.md.
// App-agnostic: what it knows about the app comes from the kit (demo/CONTRACT.md, "Verification").
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COMMANDS, VerifyError, TOOL, parse, help, exitCode } from "./verify-commands.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(HERE, "..");
// Sessions' working files, and their screenshots and videos. VERIFY_HOME moves both (the tool's own tests use it)
const STATE = process.env.VERIFY_HOME ? path.join(path.resolve(process.env.VERIFY_HOME), "state") : path.join(DEMO, ".cache", "verify");
const OUT = process.env.VERIFY_HOME ? path.join(path.resolve(process.env.VERIFY_HOME), "out") : path.join(DEMO, "out", "verify");
const rel = (f) => path.relative(process.cwd(), f) || ".";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const readSession = (name) => { try { return JSON.parse(fs.readFileSync(path.join(STATE, name, "session.json"), "utf8")); } catch (e) { return null; } };
const sessionNames = () => { try { return fs.readdirSync(STATE).filter((n) => fs.statSync(path.join(STATE, n)).isDirectory()); } catch (e) { return []; } };
/** The running session of that name, or null. A session file whose process is gone is removed. */
function running(name) {
  const s = readSession(name);
  if (!s) return null;
  if (s.pid && alive(s.pid)) return s;
  fs.rmSync(path.join(STATE, name, "session.json"), { force: true });
  return null;
}
const kitDirOf = (given) => path.resolve(given || path.join(DEMO, "kit"));
async function loadKit(dir) {
  const file = path.join(dir, "kit.mjs");
  if (!fs.existsSync(file)) throw new VerifyError("environment", `There is no demo kit at ${rel(dir)} (no kit.mjs).`, "Pass --kit <dir>, or write the kit (demo/CONTRACT.md).");
  return (await import(pathToFileURL(file))).default;
}
const dirSize = (d) => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; } catch (e) {} return n; };

async function send(session, msg, seconds) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), (seconds + 15) * 1000);
  try {
    const r = await fetch(`http://127.0.0.1:${session.port}/`, { method: "POST", headers: { "content-type": "application/json", "x-verify-token": session.token }, body: JSON.stringify(msg), signal: ctl.signal });
    return await r.json();
  } catch (e) {
    throw new VerifyError("no-session", `The session "${session.name}" did not answer (${e.name === "AbortError" ? `nothing in ${seconds + 15} s` : e.cause ? e.cause.code || e.cause.message : e.message}).`,
      `Its log: ${rel(path.join(STATE, session.name, "session.log"))}. ${TOOL} stop, then ${TOOL} start.`);
  } finally { clearTimeout(timer); }
}

// ---------- start, stop ----------
async function start(name, o, timeout) {
  const now = running(name);
  if (now) throw new VerifyError("session-exists", `The session "${name}" is already running (${now.url}, until ${now.stopsAt}).`, `Use it, stop it (${TOOL} stop${name === "default" ? "" : ` --session ${name}`}), or start another with --session <name>.`);
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(name)) throw new VerifyError("usage", `"${name}" cannot be a session name.`, "Use letters, digits, dot, dash and underscore, at most 40.");
  const kitDir = kitDirOf(o.kit);
  await loadKit(kitDir);
  let viewport = null;
  if (o.viewport) { const m = /^(\d{2,4})x(\d{2,4})$/i.exec(o.viewport); if (!m) throw new VerifyError("usage", `--viewport needs WIDTHxHEIGHT, got "${o.viewport}".`, "For example --viewport 390x693."); viewport = { width: +m[1], height: +m[2] }; }
  const maxMinutes = Math.min(120, Math.max(0.05, o["max-minutes"] ?? 20));
  const dir = path.join(STATE, name), logFile = path.join(dir, "session.log");
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(path.join(dir, "session.json"), { force: true });
  const log = fs.openSync(logFile, "w");
  const child = spawn(process.execPath, [path.join(HERE, "verify-session.mjs"), JSON.stringify({ name, dir, outDir: path.join(OUT, name), kitDir, query: o.query || "", viewport, maxMinutes,
    headed: !!o.headed, mic: !o["no-mic"], steadyFrames: !o["no-steady-frames"] })], { detached: true, stdio: ["ignore", log, log], cwd: process.cwd() });
  fs.closeSync(log);
  let exited = null;
  child.on("exit", (code) => { exited = code ?? 1; });
  child.unref();
  const t0 = Date.now();
  const logTail = () => { try { return fs.readFileSync(logFile, "utf8").trim().split("\n").filter((l) => !/^\s+at /.test(l)).slice(-6).join("\n  "); } catch (e) { return ""; } };
  for (;;) {
    const s = readSession(name);
    if (s && s.ready) return { url: s.url, app: s.app, viewport: s.viewport, pid: s.pid, stopsAt: s.stopsAt, log: rel(logFile),
      say: `started session "${name}": ${s.app} at ${s.url} in a ${s.viewport.width}×${s.viewport.height} page; it stops itself at ${s.stopsAt} (${maxMinutes} min)` };
    if ((s && s.ready === false) || exited !== null) {
      fs.rmSync(path.join(dir, "session.json"), { force: true });
      throw new VerifyError("environment", `The session could not start:\n  ${(s && s.error) || logTail() || `the process ended with status ${exited}`}`, `${TOOL} doctor says what is missing. The log: ${rel(logFile)}.`);
    }
    if (Date.now() - t0 > timeout * 1000) {
      try { process.kill(child.pid, "SIGKILL"); } catch (e) {}
      throw new VerifyError("timeout", `The session was not ready in ${timeout} s.\n  ${logTail()}`, `${TOOL} doctor says what is missing; a kit that builds something on its first start may need --timeout <more>.`);
    }
    await sleep(100);
  }
}

async function stopOne(name) {
  const s = running(name);
  if (!s) return false;
  await send(s, { command: "stop" }, 5).catch(() => {});
  for (let i = 0; i < 250 && alive(s.pid); i++) await sleep(100);       // it saves a running recording first
  if (alive(s.pid)) { try { process.kill(s.pid, "SIGTERM"); } catch (e) {} for (let i = 0; i < 50 && alive(s.pid); i++) await sleep(100); }
  if (alive(s.pid)) { try { process.kill(s.pid, "SIGKILL"); } catch (e) {} await sleep(200); }
  fs.rmSync(path.join(STATE, name, "session.json"), { force: true });
  return true;
}
async function stop(name, o) {
  const names = o.all ? sessionNames() : [name], stopped = [];
  for (const n of names) if (await stopOne(n)) stopped.push(n);
  return { stopped, say: stopped.length ? `stopped ${stopped.map((n) => `"${n}"`).join(", ")}` : o.all ? "no session was running" : `the session "${name}" was not running` };
}

// ---------- clean ----------
function clean(o) {
  const list = [], kept = [];
  for (const [root, wanted] of [[STATE, true], [OUT, !!o.outputs]]) {
    let names = [];
    try { names = fs.readdirSync(root); } catch (e) {}
    for (const n of names) {
      const p = path.join(root, n);
      if (running(n)) kept.push({ path: rel(p), why: `the session "${n}" is running` });
      else if (!wanted) kept.push({ path: rel(p), why: "screenshots and videos stay unless --outputs is given" });
      else list.push({ path: rel(p), bytes: fs.statSync(p).isDirectory() ? dirSize(p) : fs.statSync(p).size, full: p });
    }
  }
  if (!o["dry-run"]) for (const x of list) fs.rmSync(x.full, { recursive: true, force: true });
  const shown = list.map(({ full, ...x }) => x);
  const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
  return { [o["dry-run"] ? "wouldDelete" : "deleted"]: shown, kept,
    say: [shown.length ? `${o["dry-run"] ? "would delete" : "deleted"}:\n${shown.map((x) => `  ${x.path} (${mb(x.bytes)})`).join("\n")}` : `nothing to delete${o["dry-run"] ? "" : "d"}`.replace("deleted", "delete"),
      ...(kept.length ? [`kept:\n${kept.map((x) => `  ${x.path}: ${x.why}`).join("\n")}`] : [])].join("\n") };
}

// ---------- doctor ----------
function toneWav(file, seconds = 0.6, hz = 440, rate = 48000) {
  const n = Math.floor(seconds * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(0.3 * 32767 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  fs.writeFileSync(file, buf);
}
async function doctor(o) {
  const checks = [];
  const add = (name, status, detail, fix) => checks.push({ name, status, detail, ...(fix ? { fix } : {}) });
  const tryIt = async (name, fn, fix) => { try { const r = await fn(); add(name, (r && r.status) || "ok", (r && r.detail) || r || "", r && r.fix); return true; } catch (e) { add(name, "fail", String(e.message || e).split("\n").filter((l) => l.trim()).slice(0, 4).join(" | "), typeof fix === "function" ? fix(e) : fix); return false; } };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verify-doctor-"));
  let browser = null, srv = null, kit = null;
  try {
    const major = +process.versions.node.split(".")[0];
    add("node", major >= 20 ? "ok" : "fail", `Node ${process.versions.node}`, major >= 20 ? null : "Use Node 20 or later.");
    const installed = await tryIt("packages", async () => { const v = JSON.parse(fs.readFileSync(path.join(DEMO, "node_modules/playwright/package.json"), "utf8")).version; return `Playwright ${v} in ${rel(path.join(DEMO, "node_modules"))}`; }, "npm --prefix demo ci");
    const media = installed ? await import("./media.mjs") : null;
    if (media) {
      await tryIt("ffmpeg", () => {
        const ff = media.ffmpegPath(), out = path.join(tmp, "t.mp4");
        const r = spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=0.2", "-f", "lavfi", "-i", "sine=d=0.2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out], { encoding: "utf8", timeout: 30000 });
        if (r.status !== 0) throw new Error(`${ff} cannot make an H.264 + AAC mp4: ${(r.stderr || r.error || "").toString().trim().split("\n").pop()}`);
        return `${ff} makes H.264 + AAC`;
      }, "npm --prefix demo ci (installs a static ffmpeg), or install ffmpeg with libx264, or set DEMO_FFMPEG.");
      await tryIt("ffprobe", () => media.ffprobePath(), "npm --prefix demo ci, or install ffmpeg, or set DEMO_FFPROBE.");
    }
    const kitOk = await tryIt("kit", async () => {
      kit = await loadKit(kitDirOf(o.kit));
      const miss = ["app", "start"].filter((k) => !kit[k]);
      if (miss.length) throw new Error(`${rel(kitDirOf(o.kit))}/kit.mjs has no ${miss.join(", ")}`);
      const v = kit.verify || {};
      return `${kit.app}: ${Object.keys(v.probes || {}).length} probes, ${v.audio ? "scripted audio from notes" : "no scripted audio (WAV files only)"}`;
    }, "See demo/CONTRACT.md for what a kit provides.");
    if (!o.quick && installed) {
      const { launch } = await import("./browser.mjs");
      const mic = await import("./fake-mic.mjs");
      const quiet = console.log; let line = "";
      const launched = await tryIt("browser", async () => { console.log = (s) => { line = String(s); }; try { browser = await launch({ args: ["--force-device-scale-factor=2", ...mic.chromiumArgs("inject")] }); } finally { console.log = quiet; } return line.replace(/^\[demo\] browser: /, ""); },
        "npx --prefix demo playwright install chromium, or point DEMO_PLAYWRIGHT at an installed Playwright whose browsers are on this machine.");
      if (launched) {
        await tryIt("screen capture", async () => {
          const { capture, encode } = await import("./verify-video.mjs");
          const ctx = await browser.newContext({ viewport: { width: 200, height: 300 }, deviceScaleFactor: 2 });
          const page = await ctx.newPage();
          await page.setContent('<body style="margin:0;background:#e07b39"><p id="p">0</p><script>let i=0;setInterval(()=>{document.getElementById("p").textContent=++i},50)</script></body>');
          const cap = await capture(page, path.join(tmp, "frames"));
          await page.waitForTimeout(700);
          const got = await cap.stop();
          await ctx.close();
          if (got.frames.length < 3) throw new Error(`only ${got.frames.length} frame(s) in 0.7 s`);
          const v = media ? await encode({ capture: got, out: path.join(tmp, "check.mp4"), workDir: tmp }) : null;
          return `${got.frames.length} frames in 0.7 s${v ? `, made into a ${v.width}×${v.height} mp4 of ${v.seconds} s` : ""}`;
        }, "The browser gave no screencast, or ffmpeg could not encode it. Try the pinned browser: npx --prefix demo playwright install chromium.");
        if (kitOk) {
          const up = await tryIt("app with sample data", async () => {
            const t0 = Date.now();
            srv = await kit.start({ browser });
            const ctx = await browser.newContext({ viewport: kit.viewport || { width: 390, height: 693 } });
            const page = await ctx.newPage();
            const errors = [];
            page.on("pageerror", (e) => errors.push(e.message));
            await page.goto(srv.loadUrl(""));
            if (kit.ready) await kit.ready(page);
            const title = await page.title();
            await ctx.close();
            if (errors.length) return { status: "warn", detail: `"${title}" loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s, with ${errors.length} page error(s): ${errors[0]}`, fix: "The app throws while loading; that is the app's, not the tool's." };
            return `"${title}" ready in ${((Date.now() - t0) / 1000).toFixed(1)} s at ${srv.url}`;
          }, "The kit could not start the app or the app never became ready; run the kit by hand (demo/README.md).");
          if (up) await tryIt("scripted microphone", async () => {
            const ctx = await browser.newContext();
            const live = await mic.attachLive(ctx);
            const page = await ctx.newPage();
            await page.goto(srv.url + "__verify-doctor-blank");   // any page of the app's origin, where the microphone is allowed
            const wav = path.join(tmp, "tone.wav");
            toneWav(wav);
            const queued = await live.play(page, wav);
            const heard = await page.evaluate(async () => {
              const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
              const ac = new AudioContext(), an = ac.createAnalyser();
              await ac.resume();
              ac.createMediaStreamSource(stream).connect(an);
              const buf = new Float32Array(an.fftSize);
              let peak = 0;
              for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 20)); an.getFloatTimeDomainData(buf); for (const v of buf) peak = Math.max(peak, Math.abs(v)); }
              return peak;
            });
            await ctx.close();
            if (!queued.queued) throw new Error("the clip did not wait for the page to open the microphone");
            if (heard < 0.05) throw new Error(`the page opened the microphone but heard nothing (peak ${heard.toFixed(3)})`);
            return `a queued tone was heard by the page when it opened the microphone (peak ${heard.toFixed(2)})`;
          }, "The page did not hear the injected audio. Headed or another Chromium may differ; see demo/README.md, Scripted microphone.");
        }
      }
    } else if (o.quick) add("browser checks", "warn", "skipped (--quick): browser, screen capture, app with sample data, scripted microphone", `${TOOL} doctor`);
    const live = [], stale = [];
    for (const n of sessionNames()) (running(n) ? live : stale).push(n);
    const left = stale.filter((n) => dirSize(path.join(STATE, n)) > 0);
    add("sessions", "ok", `${live.length ? `running: ${live.map((n) => `"${n}" until ${readSession(n).stopsAt}`).join(", ")}` : "none running"}${left.length ? `; working files of ${left.length} stopped session(s): ${(left.reduce((a, n) => a + dirSize(path.join(STATE, n)), 0) / 1e6).toFixed(1)} MB (${TOOL} clean)` : ""}`);
    await tryIt("writable", () => { for (const d of [STATE, OUT]) { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); } return `${rel(STATE)} and ${rel(OUT)}`; }, "Make demo/.cache and demo/out writable.");
  } finally {
    try { if (srv) await srv.close(); } catch (e) {}
    try { if (browser) await browser.close(); } catch (e) {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const failed = checks.filter((c) => c.status === "fail"), warned = checks.filter((c) => c.status === "warn");
  const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" };
  return { ok: !failed.length, checks,
    say: `${checks.map((c) => `${mark[c.status]} ${c.name}: ${c.detail}${c.fix ? `\n     fix: ${c.fix}` : ""}`).join("\n")}\n${failed.length ? `${failed.length} of ${checks.length} checks failed` : `all ${checks.length} checks passed${warned.length ? ` (${warned.length} with a warning)` : ""}`}` };
}

// ---------- the command ----------
async function main(argv) {
  let parsed, json = argv.includes("--json");
  const finish = (result, code) => {
    const { say, ...data } = result;
    const text = json ? JSON.stringify(data) : say ?? "";
    const stream = !json && code ? process.stderr : process.stdout;
    stream.write(text + (text.endsWith("\n") || !text ? "" : "\n"), () => process.exit(code));
  };
  const fail = (e, command) => {
    const err = e instanceof VerifyError ? e : new VerifyError("failed", String(e.message || e).split("\n")[0], `${TOOL} doctor`);
    finish({ ok: false, ...(command ? { command } : {}), error: { code: err.code, message: err.message, next: err.next }, say: `error: ${err.message}${err.next ? `\n  next: ${err.next}` : ""}` }, exitCode(err.code));
  };
  try { parsed = parse(argv); } catch (e) { return fail(e); }
  const { name, args, options, global } = parsed;
  json = !!global.json;
  const session = global.session || process.env.VERIFY_SESSION || "default";
  try {
    if (parsed.help) {
      let kitHelp = "";
      if (name && COMMANDS[name].kitHelp) try { kitHelp = ((await loadKit(kitDirOf())).verify || {}).audioHelp || ""; } catch (e) {}
      const text = help(name, { kitHelp });
      return finish(json ? { ok: true, help: text } : { say: text }, 0);
    }
    const timeout = global.timeout ?? COMMANDS[name].timeout ?? 10;
    if (!(timeout > 0)) throw new VerifyError("usage", "--timeout needs a number of seconds above 0.", `${TOOL} ${name} --help`);
    let result;
    if (name === "start") result = await start(session, options, timeout);
    else if (name === "stop") result = await stop(session, options);
    else if (name === "clean") result = clean(options);
    else if (name === "doctor") { result = await doctor(options); return finish({ command: name, ...result }, result.ok ? 0 : 1); }
    else {
      const s = running(session);
      if (!s) throw new VerifyError("no-session", `No session "${session}" is running.`, `Start one: ${TOOL} start${session === "default" ? "" : ` --session ${session}`}.${sessionNames().filter((n) => running(n)).length ? ` Running: ${sessionNames().filter((n) => running(n)).join(", ")} (--session <name>).` : ""}`);
      const reply = await send(s, { command: name, args, options, timeout: global.timeout }, timeout);
      if (!reply.ok) return finish({ ...reply, say: `error: ${reply.error.message}${reply.error.next ? `\n  next: ${reply.error.next}` : ""}` }, exitCode(reply.error.code));
      return finish(reply, 0);
    }
    finish({ ok: true, command: name, session, ...result }, 0);
  } catch (e) { fail(e, name); }
}

main(process.argv.slice(2));
