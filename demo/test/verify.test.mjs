// Run: node demo/test/verify.test.mjs. The verification tool's own checks (demo/runner/verify.mjs), app-agnostic:
// it writes a small stand-in app and kit into a temporary folder and drives them through the command line, the
// way a session does. Headless, about a minute. Everything it starts and writes is in that folder (VERIFY_HOME),
// and it ends by checking that nothing is left running.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COMMANDS, GROUPS, NAMES, parse, help, VerifyError, exitCode } from "../runner/verify-commands.mjs";
import { probe } from "../runner/media.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, "../runner/verify.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verify-test-"));
const env = { ...process.env, VERIFY_HOME: path.join(tmp, "home"), VERIFY_SESSION: "" };
let n = 0;
const t = async (name, f) => { await f(); n++; console.log("ok", name); };
/** Run the command. → { code, out (stdout), err (stderr), json (parsed stdout, when it is JSON) } */
const v = (args, { timeout = 120000 } = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, timeout, killSignal: "SIGKILL" });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) {}
  return { code: r.status, out: r.stdout, err: r.stderr, json };
};
const ok = (args, opt) => { const r = v([...args, "--json"], opt); assert.equal(r.code, 0, `${args.join(" ")}: ${r.out}${r.err}`); assert.equal(r.json.ok, true); return r.json; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };

// ---------- another site, the stand-in app and its kit ----------
// "Another site" is a small server on its own port, which the kit knows nothing about. It writes down what reaches
// it, so a blocked navigation can be shown to have sent nothing. (A process of its own: this test waits on each
// command, and could not answer requests meanwhile.)
const hitsFile = path.join(tmp, "foreign-hits.txt"), portFile = path.join(tmp, "foreign-port.txt");
fs.writeFileSync(hitsFile, "");
fs.writeFileSync(path.join(tmp, "foreign.mjs"), `import http from "node:http"; import fs from "node:fs";
const s = http.createServer((req, res) => { fs.appendFileSync(${JSON.stringify(hitsFile)}, req.method + " " + req.url + "\\n"); res.writeHead(200, { "content-type": "text/html" }); res.end("<title>Another site</title><p id=count>not the app</p>"); });
s.listen(0, "127.0.0.1", () => fs.writeFileSync(${JSON.stringify(portFile)}, String(s.address().port)));
setTimeout(() => process.exit(0), 600000);
`);
const foreign = { process: spawn(process.execPath, [path.join(tmp, "foreign.mjs")], { stdio: "ignore" }),
  get hits() { return fs.readFileSync(hitsFile, "utf8").split("\n").filter(Boolean); }, forget() { fs.writeFileSync(hitsFile, ""); } };
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) spawnSync("sleep", ["0.05"]);
const FOREIGN = `http://127.0.0.1:${fs.readFileSync(portFile, "utf8")}`;
const kitDir = path.join(tmp, "kit"), appDir = path.join(tmp, "app"), signinDir = path.join(tmp, "signin"), badKitDir = path.join(tmp, "kit-preview");
for (const d of [kitDir, appDir, signinDir, badKitDir]) fs.mkdirSync(d);
fs.writeFileSync(path.join(signinDir, "index.html"), `<!doctype html><title>Stand-in sign-in</title><p id="who">signed in as a made-up user</p>`);
fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8"><title>Stand-in app</title>
<body style="font:16px sans-serif;margin:12px">
<h1>Stand-in</h1>
<p>Seed: <b id="seed"></b></p>
<button id="inc">Add one</button> <span id="count">0</span>
<p><input id="name" placeholder="name"> <span id="hello"></span></p>
<p><select id="pick"><option value="a">Apple</option><option value="b">Banana</option></select> <span id="picked"></span></p>
<p><button id="later">Show later</button> <span id="late" hidden>here now</span></p>
<p><button id="listen">Listen</button> <span id="heard">not listening</span></p>
<p><button id="oops">Log an error</button> <a id="away" href="${FOREIGN}/page">away</a> <a id="newtab" href="${FOREIGN}/tab" target="_blank">new tab</a>
<a id="hop" href="/__hop">by way of the server</a> <a id="signin" href="#">sign in</a> <button id="img">Fetch a picture</button></p>
<form method="post" action="${FOREIGN}/post"><input name="q" value="x"><button id="send">Send</button></form>
<p id="keys"></p><div id="ghost" hidden>ghost</div>
<div style="height:900px"></div><p id="bottom">the bottom</p>
<script>
window.count = 0; window.heard = null;
const $ = (s) => document.querySelector(s);
$("#seed").textContent = localStorage.getItem("standin") || "none";
$("#inc").onclick = () => { $("#count").textContent = ++window.count; localStorage.setItem("standin", "changed"); };
$("#name").oninput = (e) => { $("#hello").textContent = e.target.value ? "Hello, " + e.target.value : ""; };
$("#pick").onchange = (e) => { $("#picked").textContent = e.target.selectedOptions[0].label; };
$("#later").onclick = () => setTimeout(() => { $("#late").hidden = false; }, 400);
$("#oops").onclick = () => console.error("stand-in error 42");
document.onkeydown = (e) => { $("#keys").textContent = "key " + e.key; };
$("#img").onclick = () => { new Image().src = "${FOREIGN}/pixel?" + Date.now(); };
fetch("/__kit.json").then((r) => r.json()).then((k) => { $("#signin").href = k.signin; });
// Listens like an app with a tuner: the level, and the pitch from zero crossings, on animation frames
$("#listen").onclick = async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ac = new AudioContext(), an = ac.createAnalyser(); an.fftSize = 4096;
  await ac.resume();
  ac.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  window.heard = { peak: 0, hz: 0, frames: 0 };
  const tick = () => {
    an.getFloatTimeDomainData(buf);
    let peak = 0, cross = 0;
    for (let i = 1; i < buf.length; i++) { peak = Math.max(peak, Math.abs(buf[i])); if (buf[i - 1] < 0 && buf[i] >= 0) cross++; }
    window.heard.frames++;
    if (peak > 0.05) { window.heard.peak = Math.max(window.heard.peak, peak); window.heard.hz = Math.round((cross * ac.sampleRate) / buf.length); }
    $("#heard").textContent = peak > 0.05 ? "hearing " + window.heard.hz + " Hz" : "silence";
    requestAnimationFrame(tick);
  };
  tick();
};
window.appReady = true;
</script>`);
fs.writeFileSync(path.join(kitDir, "kit.mjs"), `import fs from "node:fs";
import { serveStatic } from ${JSON.stringify(pathToFileURL(path.join(HERE, "../runner/static-server.mjs")).href)};
const tone = (file, hz, seconds, leadIn) => {
  const rate = 48000, n = Math.floor((leadIn + seconds + 0.2) * rate), buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const s = i / rate - leadIn; buf.writeInt16LE(s >= 0 && s < seconds ? Math.round(0.4 * 32767 * Math.sin(2 * Math.PI * hz * s)) : 0, 44 + i * 2); }
  fs.writeFileSync(file, buf);
};
export default {
  app: "standin",
  viewport: { width: 320, height: 480 },
  start: async () => {
    // A second server on its own port that belongs to the app, as a stand-in sign-in service would
    const signin = await serveStatic(${JSON.stringify(signinDir)});
    const srv = await serveStatic(${JSON.stringify(appDir)}, { routes: {
      "/__load": (req, res, u) => {
        res.writeHead(200, { "content-type": "text/html" });
        res.end('<script>localStorage.setItem("standin","seeded");location.replace("/index.html" + ' + JSON.stringify(u.searchParams.get("q") || "") + ')</script>');
      },
      "/__kit.json": (req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ signin: signin.url })); },
      "/__hop": (req, res) => { res.writeHead(302, { location: ${JSON.stringify(FOREIGN + "/hop")} }); res.end(); },
    } });
    return { ...srv, origins: [signin.url], loadUrl: (q = "") => srv.url + "__load" + (q ? "?q=" + encodeURIComponent(q) : ""),
      close: async () => { await srv.close(); await signin.close(); } };
  },
  ready: (page) => page.waitForFunction(() => window.appReady === true),
  verify: {
    probes: { count: { about: "How often Add one was pressed.", expr: "window.count" }, heard: { about: "What the app heard.", expr: "window.heard" } },
    // The stand-in's notation: "<hz>:<seconds>", one tone
    audio: ({ notes, passage, leadIn, file }) => {
      const m = /^(\\d+):(\\d*\\.?\\d+)$/.exec(notes ?? passage.tone);
      if (!m) throw new Error('write a tone as "<hz>:<seconds>"');
      tone(file, +m[1], +m[2], leadIn);
      return { timeline: [{ t: leadIn, seconds: +m[2], label: m[1] + " Hz" }] };
    },
    audioHelp: "The stand-in kit's notation: <hz>:<seconds>.",
  },
};
`);
// The same kit, except that it names an address that is not on this machine as part of the app
fs.writeFileSync(path.join(badKitDir, "kit.mjs"), `import kit from ${JSON.stringify(pathToFileURL(path.join(kitDir, "kit.mjs")).href)};
export default { ...kit, start: async (o) => ({ ...(await kit.start(o)), origins: ["https://violin-pr-1.example.invalid/"] }) };
`);
const K = ["--kit", kitDir];

try {
  // ---------- no browser ----------
  await t("every subcommand is in a group, has a summary and examples, and its help names every option", () => {
    assert.deepEqual(GROUPS.flatMap(([, names]) => names).sort(), [...NAMES].sort());
    for (const name of NAMES) {
      const c = COMMANDS[name], h = help(name);
      assert.ok(c.summary && c.examples && c.examples.length && c.out, name);
      assert.match(h, new RegExp(`^Usage: node demo/runner/verify\\.mjs ${name}`));
      for (const k of [...Object.keys(c.options || {}), "session", "json", "timeout", "help"]) assert.ok(h.includes(`--${k}`), `${name} --help lacks --${k}`);
      for (const e of c.examples) { const p = parse(splitWords(e)); assert.equal(p.name, name, e); }
    }
    for (const name of NAMES) assert.ok(help().includes(`  ${name} `), `the list lacks ${name}`);
  });
  await t("the command line: two-word subcommands, options before and after, values with = or a space", () => {
    assert.deepEqual(parse(["watch", "start", "a + b", "--name", "x"]), { name: "watch start", help: false, args: { expression: "a + b" }, options: { name: "x" }, global: {} });
    assert.deepEqual(parse(["--session", "start", "click", "#a", "--times=3", "--json"]), { name: "click", help: false, args: { selector: "#a" }, options: { times: 3 }, global: { session: "start", json: true } });
    assert.equal(parse(["record", "stop", "--help"]).help, true);
    assert.equal(parse(["help", "audio", "play"]).name, "audio play");
    assert.deepEqual(parse(["type", "#f", "stop"]).args, { selector: "#f", text: "stop" });
  });
  await t("a wrong command line says what to type instead", () => {
    const bad = (argv, re) => assert.throws(() => parse(argv), (e) => e instanceof VerifyError && e.code === "usage" && re.test(`${e.message} ${e.next}`), argv.join(" "));
    bad(["clik", "#a"], /no subcommand "clik".*--help/);
    bad(["watch"], /Did you mean: watch start, watch read, watch stop/);
    bad(["click"], /needs <selector>.*click --help/);
    bad(["click", "a", "b"], /takes 1 argument.*Quote/);
    bad(["click", "#a", "--tiems", "2"], /no option --tiems/);
    bad(["click", "#a", "--times", "two"], /needs a number/);
    bad(["click", "#a", "--times"], /needs a value/);
    assert.equal(exitCode("usage"), 2); assert.equal(exitCode("no-session"), 3); assert.equal(exitCode("timeout"), 1);
  });
  await t("--help prints the list, and each subcommand's own help, with exit status 0", () => {
    let r = v(["--help"]);
    assert.equal(r.code, 0); assert.match(r.out, /Session:\n  start /); assert.match(r.out, /Exit status: 0 done/);
    r = v(["record", "stop", "--help"]);
    assert.equal(r.code, 0); assert.match(r.out, /^Usage: node demo\/runner\/verify\.mjs record stop \[options\]/); assert.match(r.out, /--out <file>/); assert.match(r.out, /Examples:/);
    r = v(["help", "audio", "play"]);
    assert.equal(r.code, 0); assert.match(r.out, /--notes <text>/);
    r = v(["--help", "--json"]);
    assert.equal(r.json.ok, true); assert.match(r.json.help, /^Usage:/);
  });
  await t("without a session: exit status 3, and what to do, in words and as JSON", () => {
    let r = v(["read", "#count"]);
    assert.equal(r.code, 3); assert.equal(r.out, ""); assert.match(r.err, /^error: No session "default" is running\.\n  next: Start one: node demo\/runner\/verify\.mjs start\./);
    r = v(["read", "#count", "--json", "--session", "other"]);
    assert.equal(r.code, 3); assert.equal(r.err, "");
    assert.deepEqual(Object.keys(r.json), ["ok", "command", "error"]); assert.equal(r.json.error.code, "no-session"); assert.match(r.json.error.next, /start --session other/);
    r = v(["nope"]); assert.equal(r.code, 2);
    r = v(["stop", "--json"]); assert.equal(r.code, 0); assert.deepEqual(r.json.stopped, []);
  });
  await t("a kit that is not there, or a wrong viewport, is refused before anything starts", () => {
    let r = v(["start", "--kit", path.join(tmp, "nowhere"), "--json"]);
    assert.equal(r.code, 3); assert.equal(r.json.error.code, "environment"); assert.match(r.json.error.message, /no demo kit/);
    r = v(["start", ...K, "--viewport", "wide"]); assert.equal(r.code, 2);
  });

  // ---------- a session ----------
  let session;
  await t("start: the app with its sample data, in a page; a second start is refused", () => {
    session = ok(["start", ...K, "--max-minutes", "5"]);
    assert.match(session.url, /^http:\/\/localhost:\d+\/$/); assert.equal(session.app, "standin"); assert.deepEqual(session.viewport, { width: 320, height: 480 });
    assert.ok(alive(session.pid)); assert.ok(Date.parse(session.stopsAt) > Date.now());
    assert.equal(ok(["read", "#seed"]).text, "seeded");
    const r = v(["start", ...K, "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "session-exists"); assert.match(r.json.error.next, /stop/);
  });
  await t("status says where the page is and that nothing is recording", () => {
    const s = ok(["status"]);
    assert.equal(s.page, session.url + "index.html"); assert.equal(s.title, "Stand-in app"); assert.equal(s.recording, null); assert.equal(s.pageErrors, 0);
    assert.deepEqual(s.mic, { open: false, opens: 0, playing: [], queued: [] }); assert.ok(s.minutesLeft > 4 && s.minutesLeft <= 5);
    assert.match(v(["status"]).out, /^session "default" \(standin\) on http:\/\/localhost:\d+\/index\.html; [\d.]+ min left; microphone closed; not recording; 0 uncaught page errors\n$/);
  });
  await t("click, read and eval; --times; the element's text comes back", () => {
    assert.equal(ok(["read", "#count"]).text, "0");
    const c = ok(["click", "#inc", "--times", "3"]);
    assert.equal(c.text, "Add one"); assert.equal(c.matches, 1); assert.equal(typeof c.t, "number");
    assert.equal(ok(["read", "#count"]).text, "3");
    assert.equal(ok(["eval", "@count"]).value, 3);
    assert.deepEqual(ok(["eval", "({ twice: window.count * 2, title: document.title })"]).value, { twice: 6, title: "Stand-in app" });
    assert.equal(v(["read", "#count"]).out, "3\n");
    assert.equal(ok(["click", "text=Add one"]).selector, "text=Add one");
    assert.equal(ok(["click", 'role=button[name="Add one"]']).text, "Add one");
    assert.equal(ok(["eval", "new Promise((r) => setTimeout(() => r(window.count), 50))"]).value, 5);
  });
  await t("type, press and select", () => {
    assert.equal(ok(["type", "#name", "Ada"]).value, "Ada");
    assert.equal(ok(["read", "#hello"]).text, "Hello, Ada");
    assert.equal(ok(["type", "#name", " L.", "--append"]).value, "Ada L.");
    assert.equal(ok(["type", "#name", "Bo", "--keys"]).value, "Bo");
    ok(["press", "Escape"]); assert.equal(ok(["read", "#keys"]).text, "key Escape");
    ok(["press", "ArrowLeft", "--selector", "#name"]); assert.equal(ok(["read", "#keys"]).text, "key ArrowLeft");
    assert.equal(ok(["select", "#pick", "Banana"]).value, "b"); assert.equal(ok(["read", "#picked"]).text, "Banana");
    assert.equal(ok(["select", "#pick", "a"]).value, "a");
    assert.deepEqual(ok(["read", "#pick option", "--all"]).texts, ["Apple", "Banana"]);
    assert.equal(ok(["read", "#away", "--attr", "href"]).text, `${FOREIGN}/page`);
    assert.match(ok(["read", "#count", "--html"]).text, /^<span id="count">\d+<\/span>$/);
  });
  await t("what fails says why and what to do next, with exit status 1 (2 for the command line)", () => {
    let r = v(["click", "#missing", "--timeout", "1", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "not-found"); assert.match(r.json.error.message, /Nothing on the page matches "#missing"/); assert.match(r.json.error.next, /read|screenshot/);
    r = v(["click", "#ghost", "--timeout", "1", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "timeout"); assert.match(r.json.error.next, /screenshot/);
    r = v(["type", "#inc", "x", "--timeout", "2", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "not-editable");
    r = v(["select", "#pick", "Cherry", "--json"]);
    assert.equal(r.code, 1); assert.match(r.json.error.next, /Its options: a, b/);
    r = v(["eval", "nothing.here", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "page-threw"); assert.match(r.json.error.message, /nothing is not defined/);
    r = v(["eval", "@nope", "--json"]);
    assert.equal(r.code, 2); assert.match(r.json.error.next, /@count, @heard/);
    r = v(["press", "NoSuchKey", "--json"]); assert.equal(r.code, 2);
    r = v(["wait", "--json"]); assert.equal(r.code, 2);
    r = v(["click", "#missing", "--timeout", "1"]);
    assert.equal(r.out, ""); assert.match(r.err, /^error: Nothing on the page matches "#missing" \(waited 1 s\)\.\n  next: /);
    assert.equal(ok(["read", "#ghost"]).visible, false);
  });
  await t("goto stays inside the app: another host is refused, a path is opened", () => {
    const r = v(["goto", "https://example.invalid/", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "outside-app"); assert.match(r.json.error.next, /only drives the app it started/);
    assert.equal(ok(["status"]).page, session.url + "index.html");
    assert.equal(ok(["goto", "/index.html?x=1"]).page, session.url + "index.html?x=1");
    assert.equal(ok(["read", "#seed"]).text, "changed"); // the page's stored data survives a goto
  });
  await t("reset loads the sample data again", () => {
    assert.equal(ok(["reset"]).page, session.url + "index.html");
    assert.equal(ok(["read", "#seed"]).text, "seeded"); assert.equal(ok(["eval", "@count"]).value, 0);
  });
  await t("wait: for an element, an expression, a text, a time; a timeout says what the page shows instead", () => {
    ok(["click", "#later"]);
    assert.ok(ok(["wait", "--selector", "#late"]).waited >= 0.2);
    assert.equal(ok(["wait", "--for", "window.count === 0 && 'zero'"]).value, "zero");
    ok(["wait", "--text", "here now"]); ok(["wait", "--selector", "#ghost", "--state", "hidden"]);
    assert.ok(ok(["wait", "--ms", "150"]).waited >= 0.15);
    const r = v(["wait", "--for", "window.count > 5", "--timeout", "1", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "timeout"); assert.match(r.json.error.message, /did not become true in 1 s\. It is now false\./);
  });
  await t("watch keeps every change of an expression, frame by frame, between commands", () => {
    ok(["watch", "start", "@count"]);
    ok(["watch", "start", "document.querySelector('#count').textContent", "--name", "shown", "--when", "window.count > 0"]);
    ok(["click", "#inc"]); ok(["wait", "--ms", "100"]); ok(["click", "#inc", "--times", "2"]);
    const mid = ok(["watch", "read"]);
    assert.deepEqual(mid.rows.map((r) => r.value), [0, 1, 2, 3]);
    const w = ok(["watch", "stop"]);
    assert.deepEqual(w.rows.map((r) => r.value), [0, 1, 2, 3]);
    assert.ok(w.rows.every((r, i) => r.frames >= 1 && typeof r.t === "number" && (i === 0 || r.t >= w.rows[i - 1].t)));
    assert.equal(w.rows.reduce((a, r) => a + r.frames, 0), w.frames); assert.ok(w.rows[1].frames >= 4, "the 100 ms wait is several frames");
    assert.deepEqual(ok(["watch", "stop", "--name", "shown"]).rows.map((r) => r.value), ["1", "2", "3"]);
    const r = v(["watch", "read", "--name", "nope", "--json"]);
    assert.equal(r.code, 1); assert.equal(r.json.error.code, "not-found");
    assert.equal(v(["watch", "start", "((", "--json"]).json.error.code, "page-threw");
    assert.match(v(["watch", "stop", "--name", "shown"]).out, /frames  "3"\n\d+ frames, 3 changes; stopped\n$/);
  });
  await t("scroll brings an element onto the screen", () => {
    const y0 = ok(["eval", "window.scrollY"]).value;
    ok(["scroll", "#bottom", "--block", "end"]);
    assert.ok(ok(["eval", "window.scrollY"]).value > y0 + 300);
    ok(["scroll", "h1"]);
    const at = ok(["scroll", "#bottom"]).scrollY;
    assert.equal(ok(["scroll", "#bottom", "--offset", "100"]).scrollY, at - 100, "--offset leaves room above, for a bar that stays at the top");
    assert.equal(v(["scroll", "h1", "--block", "sideways", "--json"]).code, 2);
    ok(["scroll", "h1"]);
  });
  await t("scripted audio waits for the page to open the microphone, and the page hears it", () => {
    // (a tone long enough that it is still sounding at the last check below, however slow the machine)
    const a = ok(["audio", "play", "--notes", "440:6", "--lead-in", "0.2"]);
    assert.equal(a.queued, true); assert.equal(a.startsAt, undefined); assert.deepEqual(a.timeline, [{ t: 0.2, seconds: 6, label: "440 Hz" }]);
    assert.deepEqual(ok(["status"]).mic.queued, [a.id]);
    assert.equal(ok(["read", "#heard"]).text, "not listening");
    ok(["click", "#listen"]);
    // (the stand-in's pitch is only right once its whole buffer is tone, a few frames after the onset)
    const h = ok(["wait", "--for", "window.heard && window.heard.peak > 0.2 && Math.abs(window.heard.hz - 440) <= 12 && window.heard"]).value;
    assert.ok(h.peak > 0.2 && h.frames > 0);
    ok(["wait", "--for", "/^hearing 4[34]\\d Hz$/.test(document.querySelector('#heard').textContent)"]);
    const s = ok(["status"]).mic;
    assert.equal(s.open, true); assert.deepEqual(s.playing, [a.id]);
  });
  await t("with the microphone open, audio starts at once; --wait returns when it has been played; stop stops it", () => {
    ok(["audio", "stop"]); ok(["wait", "--for", "document.querySelector('#heard').textContent === 'silence'"]);
    ok(["watch", "start", "document.querySelector('#heard').textContent", "--name", "heard"]);
    const t0 = Date.now();
    const a = ok(["audio", "play", "--passage", '{"tone":"880:0.8"}', "--lead-in", "0.1", "--wait"]);
    assert.equal(a.queued, false); assert.ok(a.startsAt > 0); assert.ok(Date.now() - t0 >= 1000, "it waited for the audio's end");
    assert.ok(Math.abs(a.timeline[0].t - (a.startsAt + 0.1)) < 0.02, "the timeline is on the session clock");
    assert.ok(a.seconds >= 1 && a.seconds < 1.3);
    assert.ok(ok(["watch", "stop", "--name", "heard"]).rows.some((r) => /^hearing 8[78]\d Hz$/.test(r.value) && r.frames >= 10), "the page heard 880 Hz for many frames");
    ok(["audio", "play", "--notes", "660:5"]);
    ok(["wait", "--for", "/^hearing 6[56]\\d Hz$/.test(document.querySelector('#heard').textContent)"]);
    assert.equal(ok(["audio", "stop"]).stopped, 1);
    ok(["wait", "--for", "document.querySelector('#heard').textContent === 'silence'"]);
    assert.equal(ok(["audio", "stop"]).stopped, 0);
    let r = v(["audio", "play", "--json"]); assert.equal(r.code, 2);
    r = v(["audio", "play", "--notes", "loud", "--json"]); assert.equal(r.code, 2); assert.match(r.json.error.message, /write a tone as/);
    r = v(["audio", "play", "--file", path.join(tmp, "none.wav"), "--json"]); assert.equal(r.code, 1); assert.equal(r.json.error.code, "not-found");
  });
  await t("a screenshot is a PNG at twice the page's size; one element can be cut out", () => {
    const s = ok(["screenshot"]);
    assert.match(s.file, /shot-1\.png$/); assert.equal(s.width, 640); assert.equal(s.height, 960);
    assert.equal(fs.readFileSync(path.resolve(s.file)).subarray(1, 4).toString(), "PNG");
    const one = ok(["screenshot", "--selector", "#inc", "--out", path.join(tmp, "inc.png")]);
    assert.ok(one.width < 300 && fs.existsSync(path.join(tmp, "inc.png")));
    assert.ok(ok(["screenshot", "--full-page"]).height > 1800);
  });
  let video;
  await t("a recording starts in the middle of the session and becomes an mp4 with the scripted audio on it", () => {
    assert.equal(v(["record", "stop", "--json"]).json.error.code, "not-recording");
    const before = ok(["eval", "@count"]).value;
    ok(["record", "start", "--max-seconds", "30"]);
    assert.equal(v(["record", "start", "--json"]).json.error.code, "already-recording");
    assert.ok(ok(["status"]).recording.seconds >= 0);
    ok(["caption", "Three more"]);
    assert.equal(ok(["read", "#__demoCap"]).text, "Three more");
    const box = "(() => { const r = document.getElementById('__demoCap').getBoundingClientRect(); return [Math.round(r.top), Math.round(innerHeight - r.bottom)]; })()";
    assert.equal(ok(["eval", box]).value[1], 14, "a caption lies over the bottom of the page");
    assert.equal(ok(["caption", "Three more", "--at", "top"]).at, "top");
    assert.equal(ok(["eval", box]).value[0], 10, "--at top puts it over the top");
    assert.equal(v(["caption", "x", "--at", "left", "--json"]).code, 2);
    ok(["click", "#inc", "--times", "3"]);
    ok(["audio", "play", "--notes", "523:0.6", "--wait"]);
    ok(["caption", "--clear"]);
    video = ok(["record", "stop", "--out", path.join(tmp, "proof.mp4")]);
    assert.equal(ok(["eval", "@count"]).value, before + 3, "recording did not reload the page");
    const info = probe(path.join(tmp, "proof.mp4"));
    const vs = info.streams.find((s) => s.codec_type === "video"), as = info.streams.find((s) => s.codec_type === "audio");
    assert.equal(vs.codec_name, "h264"); assert.equal(vs.pix_fmt, "yuv420p"); assert.equal(vs.r_frame_rate, "30/1"); assert.equal(vs.width, 640); assert.equal(vs.height, 960);
    assert.equal(as.codec_name, "aac"); assert.equal(video.audioClips, 1);
    assert.ok(video.seconds > 1.5 && video.seconds < 25 && Math.abs(+info.format.duration - video.seconds) < 0.1); assert.ok(video.frames >= 3);
    const rep = JSON.parse(fs.readFileSync(path.join(tmp, "proof.json"), "utf8"));
    assert.equal(rep.video, "proof.mp4"); assert.equal(rep.app, "standin"); assert.match(rep.browser.playwright, /^\d+\.\d+/);
    assert.ok(!JSON.stringify(rep).includes(os.homedir()), "the report names no folder of this machine");
    assert.equal(fs.statSync(path.join(env.VERIFY_HOME, "state/default/session.json")).mode & 0o077, 0, "the session file, which holds the token, is readable by this user only"); assert.match(rep.recorded, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.deepEqual(rep.actions.map((a) => a.command), ["caption", "read", "eval", "caption", "eval", "caption", "click", "audio play", "caption"]);
    assert.match(rep.actions[5].error, /--at is top or bottom/, "what was refused during the recording is in its report too");
    assert.ok(rep.actions.every((a, i) => a.at >= 0 && a.at <= rep.seconds && (i === 0 || a.at >= rep.actions[i - 1].at)));
    assert.equal(rep.audio.length, 1); assert.equal(rep.audio[0].notes[0].label, "523 Hz"); assert.deepEqual(rep.pageErrors, []);
  });
  await t("the video without sound when nothing was played, and a recording ends by itself at its limit", async () => {
    ok(["record", "start", "--max-seconds", "1"]);
    ok(["click", "#inc"]);
    await new Promise((r) => setTimeout(r, 4000));
    const r = v(["record", "stop", "--json"]);
    assert.equal(r.json.error.code, "not-recording"); assert.match(r.json.error.message, /already ended by itself \(after 1 s\): .*video-\d+\.mp4/);
    const file = path.resolve(/: (\S+\.mp4)/.exec(r.json.error.message)[1]);
    const info = probe(file);
    assert.equal(info.streams.length, 1); assert.ok(+info.format.duration >= 0.9 && +info.format.duration < 3);
  });
  await t("console keeps the page's errors and failed requests", () => {
    ok(["click", "#oops"]);
    const c = ok(["console", "--errors"]);
    assert.deepEqual(c.messages.map((m) => [m.type, m.text]), [["error", "stand-in error 42"]]);
    assert.equal(ok(["status"]).consoleErrors, 1);
    ok(["eval", "fetch('/no-such-file').then((r) => r.status)"]);
    assert.ok(ok(["console"]).messages.some((m) => m.type === "http" && /^404 GET http:\/\/localhost:\d+\/no-such-file$/.test(m.text)));
    ok(["console", "--clear"]); assert.deepEqual(ok(["console"]).messages, []);
  });
  await t("a link to another site does not take the page there: it is stopped before any request, and reported", () => {
    const count = ok(["eval", "@count"]).value, at = ok(["status"]).page;
    const c = ok(["click", "#away"]);
    assert.equal(c.blocked.length, 1); assert.match(c.blocked[0], new RegExp(`^GET ${FOREIGN}/page: the page was sent to another site; stopped before any request`));
    let st = ok(["status"]);
    assert.equal(st.page, at); assert.equal(st.inApp, true); assert.equal(st.blocked, 1);
    assert.equal(ok(["eval", "@count"]).value, count, "the page is the same page, with its state");
    assert.match(v(["click", "#away"]).out, /^clicked #away \("away"\)\nblocked: GET http:\/\/127\.0\.0\.1:\d+\/page: /);
    assert.match(ok(["eval", `location.href = ${JSON.stringify(FOREIGN + "/script")}; 1`]).blocked[0], /^GET .*\/script: /);   // a script that sets location
    assert.match(ok(["click", "#send"]).blocked[0], /^POST .*\/post: /);                                                        // a form posted elsewhere
    assert.match(ok(["click", "#newtab"]).blocked[0], /^GET .*\/tab: a new tab for another site/);                               // a link that opens a tab
    st = ok(["status"]);
    assert.equal(st.page, at); assert.equal(st.blocked, 5);
    assert.deepEqual(foreign.hits, [], "nothing reached the other site");
    const notes = ok(["console"]).messages.filter((m) => m.type === "blocked");
    assert.equal(notes.length, 5); assert.ok(notes.every((m) => typeof m.t === "number" && m.text.includes(FOREIGN)));
    assert.deepEqual(ok(["console", "--errors"]).messages, [], "a blocked navigation is not a page error");
    ok(["click", "#inc"]); assert.equal(ok(["eval", "@count"]).value, count + 1, "and the session goes on in the app");
  });
  await t("what the app itself fetches from another host is let through, and noted once", () => {
    ok(["click", "#img"]); ok(["click", "#img"]);
    ok(["wait", "--ms", "300"]);
    assert.deepEqual(foreign.hits.map((h) => h.replace(/\?.*/, "")), ["GET /pixel", "GET /pixel"]);
    const ext = ok(["console"]).messages.filter((m) => m.type === "external");
    assert.equal(ext.length, 1); assert.match(ext[0].text, new RegExp(`^the app asked ${FOREIGN} for something \\(first: GET ${FOREIGN}/pixel`));
    assert.equal(ok(["status"]).blocked, 5);
  });
  await t("an address the kit names as part of the app (a stand-in sign-in on another port) can be opened", () => {
    const c = ok(["click", "#signin"]);
    assert.equal(c.blocked, undefined);
    ok(["wait", "--for", "document.title === 'Stand-in sign-in'"]);
    const st = ok(["status"]);
    assert.equal(st.inApp, true); assert.notEqual(new URL(st.page).origin, new URL(session.url).origin);
    assert.equal(ok(["read", "#who"]).text, "signed in as a made-up user");
    ok(["goto", "/index.html"]); assert.equal(ok(["status"]).page, session.url + "index.html");
  });
  await t("if the app's own server sends the page to another site, the page is taken off it and every subcommand says how to get back", () => {
    foreign.forget();
    ok(["click", "#hop"]);
    spawnSync("sleep", ["0.5"]);
    assert.deepEqual(foreign.hits, ["GET /hop"], "a redirect is followed by the browser before the session can stop it");
    const st = ok(["status"]);
    assert.equal(st.inApp, false); assert.equal(st.page, "about:blank");
    assert.match(v(["status"]).out, /on about:blank \(NOT in the app: reset or goto <path>\)/);
    for (const args of [["read", "#count"], ["click", "#count"], ["eval", "1"], ["screenshot"], ["record", "start"], ["audio", "play", "--notes", "440:1"], ["watch", "start", "1"], ["caption", "x"], ["wait", "--ms", "1"]]) {
      const r = v([...args, "--json"]);
      assert.equal(r.code, 1, args.join(" ")); assert.equal(r.json.error.code, "outside-app");
      assert.match(r.json.error.message, new RegExp(`^The page is not in the app: it is on about:blank, after it was taken off ${FOREIGN}/hop\\. Nothing was done\\.$`));
      assert.match(r.json.error.next, /reset loads the app with its sample data again; .* goto <path> opens a page of the app/);
    }
    assert.ok(ok(["console"]).messages.some((m) => m.type === "blocked" && m.text.startsWith(`the page had left the app for ${FOREIGN}/hop`)));
    assert.equal(ok(["goto", "/index.html"]).page, session.url + "index.html");
    assert.equal(ok(["read", "#seed"]).text, "changed", "goto comes back with the app's stored data as it was");
    ok(["click", "#hop"]); ok(["status"]);
    assert.equal(ok(["reset"]).page, session.url + "index.html");
    assert.equal(ok(["read", "#seed"]).text, "seeded"); assert.equal(ok(["status"]).inApp, true);
    ok(["console", "--clear"]);
  });
  await t("a kit that names an address off this machine as part of the app is refused at start", () => {
    const r = v(["start", "--kit", badKitDir, "--session", "preview", "--json"]);
    assert.equal(r.code, 3); assert.equal(r.json.error.code, "environment");
    assert.match(r.json.error.message, /The kit started a part of it \(origins\) at https:\/\/violin-pr-1\.example\.invalid\/, which is not this machine/);
    assert.equal(v(["status", "--session", "preview", "--json"]).code, 3);
  });
  await t("a second session runs beside the first, on its own page", () => {
    const b = ok(["start", ...K, "--session", "second", "--max-minutes", "5", "--no-mic"]);
    assert.notEqual(b.url, session.url);
    ok(["click", "#inc"]);
    assert.equal(ok(["eval", "@count", "--session", "second"]).value, 0); assert.equal(ok(["eval", "@count"]).value, 1);
    assert.equal(ok(["status", "--session", "second"]).mic, null);
    assert.equal(v(["audio", "play", "--notes", "440:1", "--session", "second", "--json"]).json.error.code, "no-audio");
    const cl = v(["clean", "--json"]).json; // (what it may delete here: the log of the session that was refused above)
    assert.deepEqual(cl.deleted.map((d) => path.basename(d.path)), ["preview"]);
    assert.deepEqual(cl.kept.filter((k) => /is running/.test(k.why)).map((k) => path.basename(k.path)).sort(), ["default", "default", "second"], "clean never touches a running session");
    assert.deepEqual(ok(["stop", "--all"]).stopped.sort(), ["default", "second"]);
  });
  await t("stop leaves nothing running; it is safe to run twice", () => {
    assert.equal(alive(session.pid), false);
    assert.equal(fs.existsSync(path.join(env.VERIFY_HOME, "state/default/session.json")), false);
    assert.deepEqual(ok(["stop"]).stopped, []);
    assert.equal(v(["status", "--json"]).code, 3);
    const log = fs.readFileSync(path.join(env.VERIFY_HOME, "state/default/actions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(log.length > 40 && log.every((l) => l.utc && l.command && typeof l.t === "number")); assert.equal(log[0].command, "read");
  });
  await t("a session stops itself when its time is up, saving a recording that is still running", async () => {
    const s = ok(["start", ...K, "--session", "short", "--max-minutes", "0.1"]);
    ok(["record", "start", "--session", "short"]); ok(["click", "#inc", "--session", "short"]);
    for (let i = 0; i < 150 && alive(s.pid); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(alive(s.pid), false, "still running 15 s after a 6 s limit");
    assert.equal(v(["status", "--session", "short", "--json"]).code, 3);
    assert.match(fs.readFileSync(path.join(env.VERIFY_HOME, "state/short/session.log"), "utf8"), /stopping: its 0\.1 minutes are up\n\[verify\] recording saved: .*video-1\.mp4/);
    assert.ok(fs.existsSync(path.join(env.VERIFY_HOME, "out/short/video-1.mp4")));
  });
  await t("a session whose process was killed is noticed and can be started again", () => {
    const s = ok(["start", ...K, "--session", "killed", "--max-minutes", "5"]);
    process.kill(s.pid, "SIGKILL");
    spawnSync("sleep", ["0.5"]);
    const r = v(["read", "#count", "--session", "killed", "--json"]);
    assert.equal(r.code, 3); assert.equal(r.json.error.code, "no-session");
    const again = ok(["start", ...K, "--session", "killed", "--max-minutes", "5"]);
    assert.deepEqual(ok(["stop", "--session", "killed"]).stopped, ["killed"]); assert.equal(alive(again.pid), false);
  });
  await t("clean: --dry-run lists and deletes nothing; without --outputs the videos stay", () => {
    const state = path.join(env.VERIFY_HOME, "state"), out = path.join(env.VERIFY_HOME, "out");
    const dry = ok(["clean", "--dry-run", "--outputs"]);
    assert.equal(dry.deleted, undefined); assert.ok(dry.wouldDelete.length >= 6 && dry.wouldDelete.every((x) => x.bytes >= 0));
    assert.ok(fs.readdirSync(state).length >= 4 && fs.readdirSync(out).length >= 2, "the dry run deleted something");
    const c = ok(["clean"]);
    assert.deepEqual(fs.readdirSync(state), []); assert.ok(c.kept.every((k) => /--outputs/.test(k.why)) && c.kept.length >= 2); assert.ok(fs.readdirSync(out).length >= 2);
    ok(["clean", "--outputs"]); assert.deepEqual(fs.readdirSync(out), []);
    assert.match(v(["clean"]).out, /^nothing to delete\n$/);
  });
  await t("doctor: every check passes here, each with a detail; it leaves nothing running", () => {
    const d = v(["doctor", ...K, "--json"], { timeout: 180000 });
    assert.equal(d.code, 0, d.out + d.err);
    assert.deepEqual(d.json.checks.map((c) => c.name), ["node", "packages", "ffmpeg", "ffprobe", "kit", "browser", "screen capture", "app with sample data", "scripted microphone", "sessions", "writable"]);
    assert.ok(d.json.checks.every((c) => c.status === "ok" && c.detail), JSON.stringify(d.json.checks.filter((c) => c.status !== "ok")));
    assert.match(d.json.checks.find((c) => c.name === "kit").detail, /standin: 2 probes, scripted audio from notes/);
    const q = v(["doctor", ...K, "--quick"]);
    assert.equal(q.code, 0); assert.match(q.out, /^ok   node: Node \d+/); assert.match(q.out, /warn browser checks: skipped/); assert.match(q.out, /all \d+ checks passed \(1 with a warning\)\n$/);
  });
  await t("doctor says what is missing and how to fix it, with exit status 1", () => {
    const d = v(["doctor", "--kit", path.join(tmp, "nowhere"), "--quick", "--json"]);
    assert.equal(d.code, 1); assert.equal(d.json.ok, false);
    const k = d.json.checks.find((c) => c.name === "kit");
    assert.equal(k.status, "fail"); assert.match(k.detail, /no demo kit/); assert.match(k.fix, /CONTRACT\.md/);
    const f = spawnSync(process.execPath, [CLI, "doctor", ...K, "--quick"], { encoding: "utf8", env: { ...env, DEMO_FFMPEG: "/nonexistent/ffmpeg" } });
    assert.equal(f.status, 1); assert.match(f.stdout + f.stderr, /FAIL ffmpeg: .*\n     fix: npm --prefix demo ci/); assert.match(f.stdout + f.stderr, /1 of \d+ checks failed/);
  });
  await t("nothing this test started is still running", () => {
    const left = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.includes("verify-session.mjs") && l.includes(tmp));
    assert.deepEqual(left, []);
  });
  console.log(`${n} passed`);
} finally {
  spawnSync(process.execPath, [CLI, "stop", "--all"], { env, timeout: 60000 });
  foreign.process.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}

// "click '#a b' --times 2" → ["click", "#a b", "--times", "2"] (the examples in the help are shell lines)
function splitWords(line) {
  const out = []; let cur = "", q = null, any = false;
  for (const ch of line) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { q = ch; any = true; }
    else if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ""; any = false; }
    else cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}
