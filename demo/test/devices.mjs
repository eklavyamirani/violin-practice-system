// Several browsers ("devices") on one account, for the tests of recordings: the real app and the platform's real storage
// server (platform-kit, the version in demo/package.json) with a real folder; a stand-in Pocket ID and sync; scripted
// audio as the microphone. Used by server-files.mjs and practice-recordings.mjs.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "platform-kit/server/server.mjs";
import { PageAccess } from "platform-kit/server/access.mjs";
import { FileStore } from "platform-kit/server/store.mjs";
import { serveStatic } from "../runner/static-server.mjs";
import { writeWav } from "../kit/audio/synth.mjs";
import { renderGlides } from "../kit/audio/glides.mjs";
import * as mic from "../runner/fake-mic.mjs";
import { startIdp } from "../../mcp/test/idp.mjs";

const require = createRequire(import.meta.url);
let pw;
try { pw = await import("playwright"); } catch { pw = require("playwright"); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const AUDIO = ["audio/mp4", "audio/webm", "audio/ogg"];
// As in app-platform's gitops/apps/violin/app.yaml
const COLLECTIONS = { takes: { types: AUDIO }, ear: { types: ["audio/wav"] }, runs: { types: AUDIO, keepDays: 30 }, pages: { types: ["image/jpeg"] } };

// → { tmp, DIR, wav, check, failed(), world, srv, idp, store, device, audioFiles, close }
// world: { idpStatus, storage: false for a platform without /files, later: ms that the server's clock is ahead, requests }
export async function setUp(name, { engine = "chromium", limits = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `violin-${name}-`)), DIR = path.join(tmp, "volume");
  fs.mkdirSync(DIR);
  let bad = 0;
  const check = (what, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };
  const wav = (file, notes) => { const f = path.join(tmp, `${file}.wav`); writeWav(f, renderGlides(notes)); return f; };
  const world = { idpStatus: 200, storage: true, later: 0, requests: [] };

  // ---------- The platform's side ----------
  const idp = await startIdp(), docs = new Map();
  const store = new FileStore(DIR, COLLECTIONS, { keepFree: 0, now: () => Date.now() + world.later, log: { error: console.error }, ...limits });
  await store.start();
  const files = createApp({ access: new PageAccess({ issuer: idp.issuer, audience: "violin" }), store });
  const body = async (req) => { const l = []; for await (const c of req) l.push(c); return Buffer.concat(l).toString(); };
  const left = (res) => (e) => { if (e.code !== "ECONNRESET") throw e; res.destroy(); }; // the browser closed meanwhile
  const srv = await serveStatic(ROOT, { first(req, res, u) {
    const p = u.pathname, json = (v) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    if (p === "/runtime-config.json") return json({ oidcAuthority: `${srv.url}idp`, oidcClientId: "violin", oidcRedirectUri: srv.url }), true;
    if (p === "/idp/.well-known/openid-configuration") return json({ token_endpoint: `${srv.url}idp/token` }), true;
    if (p === "/idp/token" && world.idpStatus !== 200) { res.writeHead(world.idpStatus, { "content-type": "application/json" }); res.end('{"error":"invalid_grant"}'); return true; }
    if (p === "/idp/token") return body(req).then(async (b) => json({ access_token: await idp.token({ sub: new URLSearchParams(b).get("refresh_token"), aud: "violin" }) })).catch(left(res)), true;
    if (p.startsWith("/api/rpc/")) {
      const sub = JSON.parse(Buffer.from(req.headers.authorization.split(".")[1], "base64url")).sub, cur = docs.get(sub) || { doc: null, version: 0 };
      if (p.endsWith("get_state")) return json(cur), true;
      return body(req).then((b) => {
        const { doc, version } = JSON.parse(b);
        if (version !== cur.version) return json({ status: "conflict", ...cur });
        docs.set(sub, { doc, version: version + 1 });
        json({ status: "ok", version: version + 1 });
      }).catch(left(res)), true;
    }
    if (world.storage && (p === "/files" || p.startsWith("/files/"))) {
      res.on("finish", () => world.requests.push(`${req.method} ${p} ${res.statusCode}`));
      res.setHeader("Date", new Date(Date.now() + world.later).toUTCString());
      files(req, res);
      return true;
    }
  } });
  // The recordings on the server: their ids, or those of one collection
  const audioFiles = (kind = "") => fs.readdirSync(DIR, { recursive: true }).filter((f) => f.endsWith(".data") && f.includes(`/${kind}`)).map((f) => path.basename(f).split(".")[0]);

  // ---------- Devices ----------
  const browser = await pw[engine].launch(engine === "chromium" ? { args: mic.chromiumArgs("inject") } : {});
  // query: "?sim" for the app's own simulator instead of the scripted microphone, which Safari's engine doesn't start
  async function device(sub, file, { expired = false, query = "" } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 820, height: 1100 }, deviceScaleFactor: 2 });
    await mic.attach(ctx, "inject", file);
    if (sub) {
      const access = await idp.token({ sub, aud: "violin", ...(expired ? { exp: Math.floor(Date.now() / 1000) - 60 } : {}) });
      await ctx.addInitScript((a) => { if (!localStorage.getItem("fingerboard-coach.auth")) localStorage.setItem("fingerboard-coach.auth", a); }, JSON.stringify({ access, refresh: sub, exp: Date.now() / 1000 + 9999 }));
    }
    const page = await ctx.newPage();
    // leaving: Safari's engine reports the last sync, which the app starts on the way out, as an error of the page
    page.on("pageerror", (e) => { if (page.leaving && /access control checks/.test(e.message)) return; bad++; console.log("FAIL page error:", e.stack); });
    page.on("dialog", (d) => { page.asked = d.message(); d.accept(); });
    page.open = async () => { await page.goto(`${srv.url}index.html${query}`); await page.waitForFunction(() => typeof Mirror === "object" && typeof DB === "object" && Sync.enabled()); await page.evaluate(() => Promise.all([Takes.open(), EarLib.open()])); await page.click('.tabs button[data-tab="piece"]'); };
    // One sync, as after a change or on coming back to the app, and the recordings' round after it
    page.sync = async () => { await page.evaluate(async () => { Mirror.changed(); await Sync.syncNow(); }); await page.waitForTimeout(100); await page.waitForFunction(() => Mirror.state() !== "busy", null, { timeout: 15000 }); };
    page.has = () => page.evaluate(() => ({ takes: Takes.ids(), ear: EarLib.all().map((x) => x.id), pieces: (DB.pieces || []).length, state: Mirror.state(), space: $("#pcSpace").textContent }));
    await page.open();
    return page;
  }
  const close = async () => { await browser.close(); await srv.close(); idp.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  return { tmp, DIR, wav, check, failed: () => bad, world, srv, idp, store, device, audioFiles, close };
}
