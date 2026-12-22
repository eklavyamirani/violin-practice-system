// The README's clip, step 1 of 2: film the loop for real.
//
//   npm --prefix demo ci && npm --prefix mcp ci
//   node demo/loop/capture.mjs [--agent]        then: node demo/loop/compose.mjs
//
// It runs the app with its own sync, and Claude's connector (mcp/server.mjs) on the same progress, both on this
// machine. Three drills are played with a high 2nd finger; Claude reads them through the connector and adds a drill;
// the app syncs, the drill is played, and the last of the three is played again.
//
// --agent asks Claude (the `claude` command, signed in; it uses your plan) and keeps the session in agent-round.json.
// Without it, that kept session is replayed: the same drill goes through the same add_drills.
//
// The playing is scripted, except where you give a WAV of a real violin, starting on the drill's first note:
//   TAKE_BEFORE, TAKE_AFTER   D major, one octave up and down from the open D string
//   TAKE_DRILL                the drill Claude wrote (its notes are in agent-round.json)
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../runner/static-server.mjs";
import { launch } from "../runner/browser.mjs";
import * as mic from "../runner/fake-mic.mjs";
import { capture } from "../runner/verify-video.mjs";
import { render, writeWav } from "../kit/audio/synth.mjs";
import { fixtureFor, STORE_KEY, DEMO_SETTINGS } from "../kit/serve.mjs";
import { createApp } from "../../mcp/server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "demo/out/loop"), ROUND = path.join(HERE, "agent-round.json");
const MODEL = process.env.LOOP_MODEL; // unset: whatever `claude` uses by default. The price in the clip depends on it.
const SYSTEM = "You are a violin player's practice coach, connected to their practice app. Look across all of today's drills for one habit behind the mistakes before you decide. Then add one short drill for it (at most 10 notes, no repeat). Finish with two short sentences in plain words: the habit, then what the drill does. No markdown.";
const PROMPT = "I just practised. What's the one thing to fix, and can you add a drill for it?";
const SCALE = "n:scale:D-major:1:1@asc_desc", OTHERS = ["n:pattern:1:23@asc_desc", "n:arpeggio:A-major:1:1@asc_desc"];
const askLive = process.argv.includes("--agent");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ---------- one progress document, shared by the app's sync and the connector ----------
const state = { doc: null, version: 0 };
const put = (doc, version) => (version !== state.version ? { status: "conflict", ...state } : (Object.assign(state, { doc, version: version + 1 }), { status: "ok", version: state.version }));
const reply = (res, v) => { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };
const body = async (req) => { let s = ""; for await (const c of req) s += c; return JSON.parse(s); };
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const access = `${b64({ alg: "none" })}.${b64({ sub: "demo", exp: 4102444800 })}.x`; // a stand-in sign-in; nothing here checks it

const backup = await fixtureFor();
const db = { ...backup.progress, settings: { ...DEMO_SETTINGS, handsFree: false } };
const srv = await serveStatic(ROOT, { routes: {
  "/runtime-config.json": (q, r) => reply(r, { oidcAuthority: "http://localhost", oidcClientId: "demo", oidcRedirectUri: "http://localhost" }),
  "/api/rpc/get_state": (q, r) => reply(r, state),
  "/api/rpc/put_state": async (q, r) => { const b = await body(q); reply(r, put(b.doc, b.version)); },
} });
const store = {
  read: async () => state,
  update: async (who, change) => { const out = await change(structuredClone(state.doc)); if (out.doc) put(out.doc, state.version); return out.result; },
};
const connector = http.createServer(createApp({ settings: { resource: "http://localhost/mcp", issuer: "http://localhost", metadataUrl: "http://localhost" }, access: { verify: async () => ({ iss: "demo", sub: "demo" }) }, store }));
await new Promise((r) => connector.listen(0, "127.0.0.1", r));
const MCP = `http://127.0.0.1:${connector.address().port}/mcp`;

// ---------- Claude ----------
/** Ask Claude, with only the connector's tools. */
async function askClaude() {
  const cfg = path.join(OUT, "mcp.json");
  fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { violin: { type: "http", url: MCP } } }));
  const t0 = Date.now(), steps = [];
  let last = null, buf = "", err = "";
  const p = spawn("claude", ["-p", PROMPT, ...(MODEL ? ["--model", MODEL] : []), "--system-prompt", SYSTEM, "--tools", "", "--mcp-config", cfg, "--strict-mcp-config", "--allowedTools", "mcp__violin",
    "--setting-sources", "", "--no-session-persistence", "--output-format", "stream-json", "--verbose"], { cwd: OUT, stdio: ["ignore", "pipe", "pipe"] });
  p.stderr.on("data", (d) => { err += d; });
  p.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i)), t = +((Date.now() - t0) / 1000).toFixed(1);
      if (m.type === "assistant") for (const c of m.message.content) {
        if (c.type === "tool_use") steps.push({ t, tool: c.name.replace("mcp__violin__", ""), input: c.input });
        if (c.type === "text" && c.text.trim()) steps.push({ t, text: c.text.trim() });
      }
      if (m.type === "user") for (const c of [].concat(m.message.content)) if (c.type === "tool_result" && c.is_error) steps.push({ t, error: JSON.stringify(c.content).slice(0, 500) });
      if (m.type === "result") last = m;
    }
  });
  const timer = setTimeout(() => p.kill(), 120000);
  const code = await new Promise((r) => p.on("close", r));
  clearTimeout(timer);
  if (code || !last || last.is_error) throw new Error(`claude failed (${code}): ${err || JSON.stringify(last)}`);
  const u = last.usage;
  return { asked: new Date(t0).toISOString(), system: SYSTEM, prompt: PROMPT, steps, seconds: +((Date.now() - t0) / 1000).toFixed(1),
    usage: { input: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens, output: u.output_tokens }, listPriceUSD: +last.total_cost_usd.toFixed(4) };
}
/** Put a kept session's drill through the connector's own add_drills. */
async function replay(round) {
  const sdk = "../../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/";
  const { Client } = await import(`${sdk}index.js`), { StreamableHTTPClientTransport } = await import(`${sdk}streamableHttp.js`);
  const c = new Client({ name: "loop-demo", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(MCP)));
  const r = await c.callTool({ name: "add_drills", arguments: round.steps.findLast((s) => s.tool === "add_drills").input });
  await c.close();
  if (r.isError) throw new Error(`add_drills refused the kept drill: ${r.content[0].text}`);
}

// ---------- the app ----------
const browser = await launch({ args: mic.chromiumArgs("inject") });
const ctx = await browser.newContext({ viewport: { width: 390, height: 720 }, deviceScaleFactor: 2 });
await mic.steadyFrames(ctx);
const player = await mic.attachLive(ctx);
await ctx.addInitScript(([k, v, a]) => { if (!localStorage.getItem(k)) { localStorage.setItem(k, v); localStorage.setItem("fingerboard-coach.auth", a); } }, [STORE_KEY, JSON.stringify(db), JSON.stringify({ access, exp: 4102444800 })]);
const page = await ctx.newPage();
page.on("pageerror", (e) => { console.error("page error:", e.message); process.exitCode = 1; });

const clips = {};
/** Film the page while `during(mark)` runs; mark(name) notes a moment. */
async function film(name, during) {
  const cap = await capture(page, path.join(OUT, name)), marks = {};
  await during((m) => { marks[m] = Date.now() / 1000; });
  const c = await cap.stop();
  clips[name] = { frames: c.frames.map((f) => ({ file: path.relative(OUT, f.file), t: +(f.at - c.start).toFixed(3) })), seconds: +(c.end - c.start).toFixed(3),
    marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, +(v - c.start).toFixed(3)])) };
}
let takes = 0;
/** Play the selected drill, `cents(note, i)` off (or the WAV), and wait for its results. → their text */
async function play({ wav, cents, sec = 0.45, mark = () => {} }) {
  const notes = await page.evaluate(() => {
    document.querySelector("#results").hidden = true;
    scrollTo(0, document.querySelector("#path").getBoundingClientRect().top + scrollY - 250);
    return exById(DB.selected).notes.map((x) => ({ midi: x.midi, finger: +x.finger, name: noteName(x.midi) }));
  });
  let file = wav;
  if (!file) {
    file = path.join(OUT, `take-${++takes}.wav`);
    writeWav(file, render(notes.map((x, i) => ({ midi: x.midi, cents: cents(x, i), sec })), { leadIn: 0.5 }).samples);
  }
  await player.play(page, path.resolve(file));
  await page.click("#startBtn");
  mark("start");
  await page.waitForFunction(() => !document.querySelector("#results").hidden, null, { timeout: 25000 });
  mark("results");
  return page.evaluate(() => document.querySelector("#resultsBox").innerText);
}
const select = (id) => page.evaluate((id) => { document.querySelector("#results").hidden = true; document.querySelector('.tabs button[data-tab="practice"]').click(); selectEx(id); }, id);
const sync = () => page.evaluate(() => Sync.syncNow());
const wobble = (i) => [2, -3, 1, 4, -2][i % 5];
const high2nd = (x, i) => (/♯/.test(x.name) && x.finger === 2 ? 31 : 0) + wobble(i);

try {
  await page.goto(`${srv.url}index.html`);
  await page.waitForFunction(() => typeof DB === "object" && DB.xp > 0 && Sync.enabled());
  const texts = {};
  for (const id of OTHERS) { await select(id); await play({ cents: high2nd, sec: 0.4 }); await page.waitForTimeout(700); }
  await select(SCALE);
  await film("before", async (mark) => { texts.before = await play({ wav: process.env.TAKE_BEFORE, cents: high2nd, mark }); await page.waitForTimeout(600); });
  await sync();
  await page.waitForTimeout(500);
  if (!state.doc) throw new Error(`the app did not sync: ${await page.evaluate(() => document.querySelector("#syncStatus").textContent)}`);

  if (askLive) fs.writeFileSync(ROUND, JSON.stringify(await askClaude(), null, 2) + "\n");
  const round = JSON.parse(fs.readFileSync(ROUND, "utf8"));
  if (!askLive) await replay(round);

  await film("arrives", async (mark) => {
    await page.evaluate(() => { document.querySelector("#results").hidden = true; document.querySelector('.tabs button[data-tab="drills"]').click(); document.querySelector("#customList").scrollIntoView(); scrollBy(0, -260); });
    await page.waitForTimeout(400);
    mark("sync");
    await sync();
    await page.waitForFunction(() => DB.custom.length > 0, null, { timeout: 5000 });
    await page.evaluate(() => { document.querySelector("#customList").scrollIntoView(); scrollBy(0, -260); });
    await page.waitForTimeout(700);
  });
  const drill = await page.evaluate(() => {
    const d = DB.custom.at(-1);
    document.querySelector('.tabs button[data-tab="practice"]').click();
    selectEx(EXERCISES.find((e) => e.name === d.title).id);
    return d;
  });
  await film("drill", async (mark) => { texts.drill = await play({ wav: process.env.TAKE_DRILL, cents: (x, i) => (x.finger === 2 ? Math.max(3, 9 - i) : wobble(i)), mark }); await page.waitForTimeout(400); });
  await page.waitForTimeout(700);
  await select(SCALE);
  await film("after", async (mark) => { texts.after = await play({ wav: process.env.TAKE_AFTER, cents: (x, i) => (x.finger === 2 ? 5 : wobble(i)), mark }); await page.waitForTimeout(1200); });
  fs.writeFileSync(path.join(OUT, "capture.json"), JSON.stringify({ clips, texts, drill }, null, 1));
  console.log(`${texts.before.slice(0, 1200)}\n-----\n${JSON.stringify(round.steps, null, 1)}\n${JSON.stringify([round.usage, round.listPriceUSD, round.seconds])}\n-----\n${texts.after.slice(0, 500)}`);
} finally {
  await browser.close();
  connector.close(); connector.closeAllConnections();
  await srv.close();
}
