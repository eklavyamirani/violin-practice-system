// Run: npm --prefix mcp ci; node demo/test/server-files.mjs [--shots <dir>]
// Recordings on the server and on every signed-in device, end to end: the real app in several browsers ("devices"), the real
// server (mcp/server.mjs) with a real folder, a stand-in Pocket ID, scripted violin-like audio as the microphone.
//  1. A performance recorded on one device plays on another, byte for byte the same; an Ear tab note too.
//  2. "Delete recording" on one device takes it from the server and the other device; the analysis stays.
//  3. A performance deleted while offline is deleted everywhere once online.
//  4. An emptied server gets the recordings again from the devices; a cleared browser gets them again from the server.
//  5. Someone else signed in sees nothing. Signed out, or on a server without a volume, recordings stay on the device.
//  6. A token that ran out is renewed in the middle of an upload.
//  7. Recorded offline, the app doesn't claim it's on the server; recorded during a slow upload, it follows by itself.
//  8. A long recording goes in pieces: when the connection drops, the upload continues where it stopped.
//  9. A sign-in that can't be renewed now (offline, the sign-in service down) is kept; one that is refused ends.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../runner/static-server.mjs";
import { writeWav } from "../kit/audio/synth.mjs";
import { renderGlides } from "../kit/audio/glides.mjs";
import * as mic from "../runner/fake-mic.mjs";
import { startIdp } from "../../mcp/test/idp.mjs";
import { createApp } from "../../mcp/server.mjs";
import { AccessCheck, PageAccess } from "../../mcp/auth.mjs";
import { FileStore } from "../../mcp/files.mjs";

const require = createRequire(import.meta.url);
let pw;
try { pw = await import("playwright"); } catch { pw = require("playwright"); }
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const SHOTS = opt("--shots");
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "violin-server-files-")), DIR = path.join(tmp, "volume");
fs.mkdirSync(DIR);
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) bad++; };
const wav = (name, notes) => { const f = path.join(tmp, `${name}.wav`); writeWav(f, renderGlides(notes)); return f; };
const TUNE = wav("tune", Array.from({ length: 40 }, (_, i) => ({ midi: [69, 71, 73, 74][i % 4], cents: 2, sec: 0.6 })));
const LONG = wav("long", [{ rest: 1.5 }, { midi: 69, cents: 3, sec: 6 }]);

// ---------- The platform's side ----------
const idp = await startIdp(), docs = new Map(), requests = [];
const access = { issuer: idp.issuer, pageAudience: "violin", audiences: ["x"], allowedGroups: ["x"], resource: "x", metadataUrl: "x" };
const store = new FileStore(DIR, { keepFree: 0 });
await store.start();
const withFiles = createApp({ settings: access, access: new AccessCheck(access), store: {}, files: { access: new PageAccess(access), store } });
const without = createApp({ settings: access, access: new AccessCheck(access), store: {} });
let connector = withFiles, idpStatus = 200;
const body = async (req) => { const l = []; for await (const c of req) l.push(c); return Buffer.concat(l).toString(); };
const srv = await serveStatic(ROOT, { first(req, res, u) {
  const p = u.pathname, json = (v) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
  if (p === "/runtime-config.json") return json({ oidcAuthority: `${srv.url}idp`, oidcClientId: "violin", oidcRedirectUri: srv.url }), true;
  if (p === "/idp/.well-known/openid-configuration") return json({ token_endpoint: `${srv.url}idp/token` }), true;
  if (p === "/idp/token" && idpStatus !== 200) { res.writeHead(idpStatus, { "content-type": "application/json" }); res.end('{"error":"invalid_grant"}'); return true; }
  if (p === "/idp/token") return body(req).then(async (b) => json({ access_token: await idp.token({ sub: new URLSearchParams(b).get("refresh_token"), aud: "violin" }) })), true;
  if (p.startsWith("/api/rpc/")) {
    const sub = JSON.parse(Buffer.from(req.headers.authorization.split(".")[1], "base64url")).sub, cur = docs.get(sub) || { doc: null, version: 0 };
    if (p.endsWith("get_state")) return json(cur), true;
    return body(req).then((b) => {
      const { doc, version } = JSON.parse(b);
      if (version !== cur.version) return json({ status: "conflict", ...cur });
      docs.set(sub, { doc, version: version + 1 });
      json({ status: "ok", version: version + 1 });
    }), true;
  }
  if (p === "/files" || p.startsWith("/files/")) { res.on("finish", () => requests.push(`${req.method} ${p} ${res.statusCode}`)); connector(req, res); return true; }
} });
const isTake = (x) => /^\d{10,}$/.test(x); // not an Ear tab note
const audioFiles = () => fs.readdirSync(DIR, { recursive: true }).filter((f) => f.endsWith(".data")).map((f) => path.basename(f).split(".")[0]);

// ---------- Devices ----------
const browser = await pw.chromium.launch({ args: mic.chromiumArgs("inject") });
async function device(sub, file = TUNE, { expired = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1100 }, deviceScaleFactor: 2 });
  await mic.attach(ctx, "inject", file);
  if (sub) {
    const access = await idp.token({ sub, aud: "violin", ...(expired ? { exp: Math.floor(Date.now() / 1000) - 60 } : {}) });
    await ctx.addInitScript((a) => { if (!localStorage.getItem("fingerboard-coach.auth")) localStorage.setItem("fingerboard-coach.auth", a); }, JSON.stringify({ access, refresh: sub, exp: Date.now() / 1000 + 9999 }));
  }
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { bad++; console.log("FAIL page error:", e.message); });
  page.on("dialog", (d) => { page.asked = d.message(); d.accept(); });
  page.open = async () => { await page.goto(`${srv.url}index.html`); await page.waitForFunction(() => typeof Mirror === "object" && typeof DB === "object" && Sync.enabled()); await page.evaluate(() => Promise.all([Takes.open(), EarLib.open()])); await page.click('.tabs button[data-tab="piece"]'); };
  // One sync, as after a change or on coming back to the app, and the recordings' round after it
  page.sync = async () => { await page.evaluate(async () => { Mirror.changed(); await Sync.syncNow(); }); await page.waitForTimeout(100); await page.waitForFunction(() => Mirror.state() !== "busy", null, { timeout: 15000 }); };
  page.has = () => page.evaluate(() => ({ takes: Takes.ids(), ear: EarLib.all().map((x) => x.id), pieces: (DB.pieces || []).length, state: Mirror.state(), space: $("#pcSpace").textContent }));
  await page.open();
  return page;
}
const record = async (page, n) => {
  await page.fill("#pcTitle", "Test Tune");
  await page.click("#pcStart");
  await page.waitForFunction(() => piece && piece.rec && piece.frames.filter((f) => f.m !== null).length > 150, null, { timeout: 20000 });
  await page.click("#pcStop");
  await page.waitForFunction((k) => Takes.count() === k, n, { timeout: 10000 });
};
const hash = (page, id) => page.evaluate(async (x) => { const b = await (await Takes.get(x)).arrayBuffer(); return [b.byteLength, ...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].join(); }, id);

try {
  const ipad = await device("me");
  await record(ipad, 1); await record(ipad, 2);
  await ipad.sync();
  const a = await ipad.has();
  check("1. recorded on one device, and on the server", a.takes.length === 2 && a.state === "ok" && audioFiles().sort().join() === a.takes.map(String).sort().join(), [a, audioFiles()]);
  check("1. the Piece tab says so", /2 recordings on this device.*also on the server.*only for your account/.test(a.space), a.space);
  if (SHOTS) await ipad.screenshot({ path: path.join(SHOTS, "1-ipad.png") });

  const phone = await device("me", LONG);
  await phone.waitForFunction(() => Takes.count() === 2, null, { timeout: 15000 });
  const b = await phone.has(), id = a.takes[0];
  check("1. another device gets them by itself, byte for byte", b.pieces === 2 && (await hash(phone, id)) === (await hash(ipad, id)), b);
  await phone.click('#pcHistory .drow >> nth=0 >> [data-act="view"]');
  await phone.waitForFunction(() => { const x = $("#pcAudio"); return x && isFinite(x.duration) && x.duration > 1; }, null, { timeout: 10000 });
  await phone.evaluate(() => $("#pcAudio").play());
  await phone.waitForFunction(() => $("#pcAudio").currentTime > 0.3, null, { timeout: 5000 });
  check("1. and plays them", true);
  await phone.waitForSelector("#pcThenNow [data-tn]");
  check("1. Then and now works with them", true);
  await phone.evaluate(() => { $("#pcAudio").pause(); });

  await phone.click('.tabs button[data-tab="ear"]');
  await phone.evaluate(() => earRecStart([Ear.stringSpots(Ear.STRING_STAGES[0]).concat(earNotes()).find((x) => x.midi === 69)]));
  await phone.waitForFunction(() => EarLib.all().length === 1, null, { timeout: 20000 });
  await phone.sync(); await ipad.sync();
  const note = (p) => p.evaluate(() => { const x = EarLib.all()[0]; return x && JSON.stringify({ ...x, pcm: [x.pcm.length, ...x.pcm.slice(2000, 2040)] }); });
  check("1. an Ear tab note reaches the other device unchanged", (await note(ipad)) === (await note(phone)) && !!(await note(ipad)), [await note(ipad), await note(phone)]);
  await ipad.reload(); await ipad.open();
  check("1. and is still there after a reload", !!(await note(ipad)));

  await phone.click('.tabs button[data-tab="piece"]');
  const gone = await phone.evaluate(() => DB.pieces[0].id);
  await phone.click('#pcHistory .drow >> nth=0 >> [data-act="wipe"]');
  await phone.waitForFunction(() => Takes.count() === 1);
  check("2. the question says where it goes from", /here, on the server and on your other devices/.test(phone.asked), phone.asked);
  await phone.sync();
  check("2. gone from the server", !audioFiles().includes(String(gone)), audioFiles());
  await ipad.sync();
  const c = await ipad.has();
  check("2. and from the other device; its analysis stays", !c.takes.includes(gone) && c.takes.length === 1 && c.pieces === 2, c);

  await ipad.context().setOffline(true);
  await ipad.click('#pcHistory .drow >> nth=1 >> [data-act="del"]');
  await ipad.waitForFunction(() => Takes.count() === 0 && DB.pieces.length === 1);
  await ipad.evaluate(() => Sync.syncNow());
  check("3. deleted offline: still on the server", audioFiles().filter(isTake).length === 1, audioFiles());
  await ipad.context().setOffline(false);
  await ipad.sync(); await phone.sync();
  const d = await phone.has();
  check("3. online again: gone everywhere", audioFiles().filter(isTake).length === 0 && d.takes.length === 0 && d.pieces === 1, [audioFiles(), d]);

  await record(ipad, 1);
  await ipad.sync(); await phone.sync();
  for (const f of fs.readdirSync(DIR)) if (f !== ".tmp") fs.rmSync(path.join(DIR, f), { recursive: true });
  await phone.sync(); await ipad.sync();
  const e = [await phone.has(), await ipad.has()];
  check("4. an emptied server: nothing deleted on the devices, everything uploaded again", e.every((x) => x.takes.length === 1 && x.ear.length === 1) && audioFiles().length === 2, [e, audioFiles()]);
  const cleared = await device("me");
  await cleared.waitForFunction(() => Takes.count() === 1 && EarLib.all().length === 1, null, { timeout: 15000 });
  check("4. a cleared browser gets everything again", audioFiles().length === 2);

  const other = await device("someone-else");
  await other.sync();
  const o = await other.has();
  check("5. someone else sees nothing", o.state === "ok" && !o.takes.length && !o.ear.length && !o.pieces, o);
  const out = await device(null), before = requests.length;
  await record(out, 1);
  await out.waitForTimeout(5000);
  const s = await out.has();
  check("5. signed out: on the device only, and offers the sign-in", requests.length === before && /on this device only.*Sign in/.test(s.space), [s, requests.slice(before)]);
  if (SHOTS) await out.locator("#pcHistory").locator("..").screenshot({ path: path.join(SHOTS, "5-signed-out.png") });
  connector = without;
  await other.fill("#pcTitle", "x"); await record(other, 1); await other.sync();
  const n = await other.has();
  check("5. a server without a volume: on the device only, no error", n.state === "off" && n.takes.length === 1 && /on this device only/.test(n.space) && !/Sign in/.test(n.space), n);
  connector = withFiles;

  requests.length = 0;
  const late = await device("third", TUNE, { expired: true });
  await record(late, 1); await late.sync();
  check("6. a token that ran out is renewed", (await late.has()).state === "ok" && requests.some((x) => /^PUT .* 200$/.test(x)), requests);
  // and in the middle: the next upload is refused once, then sent again with the new token
  const stale = await idp.token({ sub: "third", aud: "violin", exp: Math.floor(Date.now() / 1000) - 60 });
  await record(late, 2);
  await late.route("**/files", async (route) => { const r = await route.fetch(); await late.evaluate((t) => { const x = JSON.parse(localStorage.getItem("fingerboard-coach.auth")); localStorage.setItem("fingerboard-coach.auth", JSON.stringify({ ...x, access: t, exp: Date.now() / 1000 + 9999 })); }, stale); await route.fulfill({ response: r }); });
  requests.length = 0;
  await late.sync();
  const puts = requests.filter((x) => x.startsWith("PUT")).map((x) => x.split(" ")[2]);
  check("6. also between the list and the upload", puts.join() === "401,200", requests);

  await late.unroute("**/files");
  await late.context().setOffline(true);
  await record(late, 3);
  const off = await late.has();
  check("7. recorded offline: says it goes with the next sync", off.state === "wait" && /with the next sync/.test(off.space) && !/also on the server/.test(off.space), off);
  await late.context().setOffline(false);
  await late.route("**/files/takes/*", async (route) => { await new Promise((r) => setTimeout(r, 5500)); await route.continue(); }); // longer than the 4 s a change waits for its sync
  await late.evaluate(async () => {
    Mirror.changed(); await Sync.syncNow();
    if (Mirror.state() !== "busy") await new Promise((r) => { const t = setInterval(() => { if (Mirror.state() === "busy") { clearInterval(t); r(); } }, 5); });
    // another performance while this one uploads, after the round has listed what to send
    const id = Date.now(), audio = await Takes.get(Takes.ids()[0]);
    DB.pieces = [{ ...DB.pieces[0], id }, ...DB.pieces]; save();
    await Takes.put(id, audio);
    // and a deletion of something the server can't know, which must not block the rest
    Mirror.removed("ear", "nonsense"); Mirror.changed();
  });
  await late.waitForFunction(() => Mirror.state() === "ok" && !localStorage.getItem("fingerboard-coach.files"), null, { timeout: 20000 }).catch(() => {});
  const third = fs.readdirSync(DIR).filter((d) => d !== ".tmp").map((d) => fs.readdirSync(path.join(DIR, d), { recursive: true }).filter((f) => f.endsWith(".data"))).find((l) => l.filter((f) => f.includes("takes")).length === 4);
  check("7. recorded during an upload: follows by itself; a refused deletion doesn't block it", !!third && (await late.has()).state === "ok", [third, await late.has(), await late.evaluate(() => localStorage.getItem("fingerboard-coach.files"))]);

  const long = await device("fourth");
  await record(long, 1); await long.sync();
  const sent = [], longId = Date.now();
  await long.route("**/files/takes/*", async (route) => {
    const u = new URL(route.request().url()), n = (route.request().postDataBuffer() || "").length;
    if (sent.length === 4) { sent.push("lost"); return route.abort("connectionreset"); } // 1 empty piece and 3 full ones got there
    sent.push([route.request().method(), Number(u.searchParams.get("from")), n].join(" "));
    if (sent.length === 8) await long.evaluate(() => Sync.syncNow()); // an ordinary sync during the upload
    await route.continue();
  });
  await long.evaluate(async (id) => {
    const audio = new Uint8Array(3e6).map((_, i) => (i * 31 + (i >> 8)) % 256);
    DB.pieces = [{ ...DB.pieces[0], id }, ...DB.pieces]; save();
    await Takes.put(id, new Blob([audio], { type: "audio/mp4" }));
  }, longId);
  await long.sync();
  const K = 512 * 1024, half = [(await long.evaluate(() => Mirror.state())), audioFiles().includes(String(longId))];
  check("8. the connection drops: not on the server yet, and the app doesn't say it is", half.join() === "error,false", half);
  await long.sync();
  check("8. and says so when it's done, also after a sync meanwhile", (await long.evaluate(() => Mirror.state())) === "ok", await long.has());
  check("8. the next try continues where it stopped", audioFiles().includes(String(longId))
    && sent.join() === ["PATCH 0 0", `PATCH 0 ${K}`, `PATCH ${K} ${K}`, `PATCH ${2 * K} ${K}`, "lost", "PATCH 0 0", `PATCH ${3 * K} ${K}`, `PATCH ${4 * K} ${K}`, `PATCH ${5 * K} ${3e6 - 5 * K}`].join(), sent);
  const long2 = await device("fourth");
  await long2.waitForFunction(() => Takes.count() === 2, null, { timeout: 15000 });
  check("8. and it's the same on another device", (await hash(long2, longId)) === (await hash(long, longId)));
  const away = await device("fifth");
  await away.sync();
  const later = async () => { // the token has run out
    await away.evaluate(async () => {
      const a = JSON.parse(localStorage.getItem("fingerboard-coach.auth"));
      if (a) localStorage.setItem("fingerboard-coach.auth", JSON.stringify({ ...a, exp: 1 }));
      Mirror.changed(); await Sync.syncNow();
    });
    return away.evaluate(() => [Sync.signedIn(), $("#syncStatus").textContent, keptNote()]);
  };
  await away.context().setOffline(true);
  const gone1 = await later();
  check("9. offline: still signed in, and says it syncs later", gone1[0] && /Offline: will sync later/.test(gone1[1]) && !/Sign in/.test(gone1[2]), gone1);
  await away.context().setOffline(false);
  for (idpStatus of [503, 404, 429]) {
    const x = await later();
    check(`9. the sign-in service answers ${idpStatus}: still signed in`, x[0] && /Sync failed/.test(x[1]), x);
  }
  idpStatus = 200;
  const back = await later();
  check("9. and the next sync works", back[0] && /Synced/.test(back[1]), back);
  idpStatus = 400;
  const refused = await later();
  check("9. a refused renewal signs out", !refused[0] && /on this device only.*Sign in/.test(refused[2]), refused);
  idpStatus = 200;

} finally {
  await browser.close();
  await srv.close(); idp.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
