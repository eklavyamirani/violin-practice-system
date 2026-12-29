// Recordings on the server, over HTTP: the real server and a real folder, with a stand-in Pocket ID.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server.mjs";
import { AccessCheck, PageAccess } from "../auth.mjs";
import { FileStore } from "../files.mjs";
import { settingsFromEnv } from "../settings.mjs";
import { base, listen, startIdp } from "./idp.mjs";

const quiet = { info() {}, warn() {}, error() {} };
let idp, app, url, dir, kept, now = Date.UTC(2026, 11, 29, 12);
const start = async (o = {}) => {
  kept = new FileStore(dir, { keepFree: 0, now: () => now, log: quiet, ...o });
  await kept.start();
  const s = { issuer: idp.issuer, pageAudience: "violin", resource: `${url}/mcp`, audiences: [`${url}/mcp`], allowedGroups: ["platform-admins"], metadataUrl: "x" };
  return createApp({ settings: s, access: new AccessCheck(s, { log: quiet }), store: { read: async () => ({ doc: null }) }, files: { access: new PageAccess(s, { log: quiet }), store: kept }, log: quiet });
};
let handler;
test.before(async () => {
  idp = await startIdp({ "user-1": ["platform-admins"] });
  app = await listen((req, res) => handler(req, res));
  url = base(app);
});
test.after(() => { idp.close(); app.close(); });
test.beforeEach(async () => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "violin-files-")); handler = await start(); });
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const auth = async (sub = "user-1", o = {}) => ({ Authorization: `Bearer ${await idp.token({ sub, aud: "violin", ...o })}` });
const call = async (method, p, { sub, body, type = "audio/mp4", headers = {}, token } = {}) =>
  fetch(url + p, { method, body, headers: { ...(token || (await auth(sub))), ...(body ? { "Content-Type": type } : {}), ...headers } });
const list = async (sub) => (await call("GET", "/files", { sub })).json();
const onDisk = () => fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile());
const T = 1798500000000, TAKE = `/files/takes/${T}`, audio = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

test("a recording comes back byte for byte, with its type, time and details", async () => {
  const meta = { note: "B♭4", cents: -3 };
  assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: audio, type: "audio/mp4; codecs=mp4a.40.2", headers: { "X-File-Meta": encodeURIComponent(JSON.stringify(meta)) } })).status, 200);
  assert.deepEqual(await list(), { files: [{ kind: "takes", id: String(T), t: T, type: "audio/mp4; codecs=mp4a.40.2", bytes: 5000, stored: now, meta }], deleted: [] });
  const r = await call("GET", TAKE);
  assert.equal(r.headers.get("content-type"), "audio/mp4; codecs=mp4a.40.2");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(audio));
});

test("only its owner reaches a recording, and nobody without the page's own token", async () => {
  await call("PUT", `${TAKE}?t=${T}`, { body: audio });
  assert.deepEqual(await list("user-2"), { files: [], deleted: [] });
  assert.equal((await call("GET", TAKE, { sub: "user-2" })).status, 404);
  assert.equal((await call("DELETE", `${TAKE}?t=${now}`, { sub: "user-2" })).status, 200, "deletes in their own folder only");
  assert.equal((await list()).files.length, 1);
  const refused = { "no token": {}, "Claude's token": await auth("user-1", { aud: `${url}/mcp` }), "another app's": await auth("user-1", { aud: "workout" }),
    "another issuer's": await auth("user-1", { iss: "https://elsewhere.example" }), expired: await auth("user-1", { exp: Math.floor(Date.now() / 1000) - 60 }), junk: { Authorization: "Bearer a.b.c" } };
  for (const [what, token] of Object.entries(refused)) for (const [m, p] of [["GET", "/files"], ["GET", TAKE], ["PUT", `${TAKE}?t=${T + 1}`], ["DELETE", `${TAKE}?t=${now}`]])
    assert.equal((await call(m, p, { token, body: m === "PUT" ? audio : undefined })).status, 401, `${what}: ${m} ${p}`);
  assert.equal((await fetch(`${url}/mcp`, { method: "POST", headers: await auth(), body: "{}" })).status, 401, "the page's token doesn't open Claude's door");
  assert.equal((await list()).files.length, 1);
});

test("the newest version wins; late and repeated requests change nothing", async () => {
  const E = "/files/ear/69A", put = (t, b) => call("PUT", `${E}?t=${t}`, { body: b, type: "audio/wav" }), body = async () => Buffer.from(await (await call("GET", E)).arrayBuffer()).toString();
  assert.equal((await put(100, "one")).status, 200);
  assert.equal((await put(100, "ONE")).status, 200);
  assert.equal(await body(), "one", "the same version again is accepted and ignored");
  assert.equal((await put(200, "two")).status, 200);
  assert.equal((await put(150, "late")).status, 409);
  assert.equal(await body(), "two");
  assert.equal((await call("DELETE", `${E}?t=150`)).status, 409, "deleted before it was recorded again");
  assert.equal(await body(), "two");
  assert.equal(onDisk().filter((f) => f.endsWith(".data")).length, 1, "the old version is gone from the disk");
});

test("a deletion removes the audio at once, is told to other devices, and outlives a late upload", async () => {
  await call("PUT", `${TAKE}?t=${T}`, { body: audio });
  assert.equal((await call("DELETE", `${TAKE}?t=${now}`)).status, 200);
  assert.equal((await call("GET", TAKE)).status, 404);
  assert.deepEqual(await list(), { files: [], deleted: [{ kind: "takes", id: String(T), t: now }] });
  assert.equal(onDisk().filter((f) => f.endsWith(".data")).length, 0);
  assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: audio })).status, 409, "another device's copy doesn't bring it back");
  assert.equal((await call("DELETE", `/files/takes/${T + 5}?t=${now}`)).status, 200, "also one the server never had");
  assert.equal((await list()).deleted.length, 2);
  now += 366 * 86400000;
  assert.deepEqual((await list()).deleted, [], "forgotten after a year");
  now -= 366 * 86400000;
});

test("a note recorded again after it was deleted is kept", async () => {
  await call("PUT", "/files/ear/69A?t=100", { body: "one", type: "audio/wav" });
  await call("DELETE", "/files/ear/69A?t=200");
  assert.equal((await call("PUT", "/files/ear/69A?t=300", { body: "two", type: "audio/wav" })).status, 200);
  assert.deepEqual((await list()).deleted, []);
  assert.equal((await list()).files[0].t, 300);
});

test("names, types, times and details that don't belong are refused, and nothing is written", async () => {
  for (const p of ["/files/takes/..%2f..%2fetc", "/files/takes/12", "/files/ear/69X", "/files/other/69A", "/files/__proto__/69A", "/files/constructor/1", "/files/ear/69A/x", "/files/ear/69A.json", "/files/ear/"]) {
    for (const m of ["GET", "PUT", "DELETE"]) assert.equal((await call(m, `${p}?t=5`, { body: m === "PUT" ? "x" : undefined, type: "audio/wav" })).status, 404, `${m} ${p}`);
  }
  assert.equal((await fetch(`${url}/filesystem`, { headers: await auth() })).status, 404);
  for (const type of ["text/html", "image/svg+xml", "audio/wav", ""]) assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: audio, type })).status, 415, type);
  for (const t of ["", "0", "-5", "abc", "1.5", String(now + 2 * 86400000)]) assert.equal((await call("PUT", `${TAKE}?t=${t}`, { body: audio })).status, 400, `t=${t}`);
  for (const m of ["nope", "%7B", encodeURIComponent("[1]"), encodeURIComponent(JSON.stringify({ a: "x".repeat(5000) }))]) assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: audio, headers: { "X-File-Meta": m } })).status, 400);
  assert.equal((await call("POST", TAKE, { body: audio })).status, 405);
  assert.equal((await call("POST", "/files", { body: audio })).status, 405);
  assert.deepEqual(onDisk(), []);
});

test("limits: one file, one person (uploads under way included), and the disk", async () => {
  handler = await start({ maxFile: 6000, maxPerson: 12000 });
  assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: Buffer.alloc(6001) })).status, 413);
  const both = await Promise.all([1, 2, 3].map((i) => call("PUT", `/files/takes/${T + i}?t=${T + i}`, { body: audio })));
  assert.ok(both.filter((r) => r.status === 200).length <= 2 && both.some((r) => r.status === 507), both.map((r) => r.status).join());
  assert.equal((await call("PUT", `${TAKE}?t=${T}`, { sub: "user-2", body: audio })).status, 200, "someone else still has room");
  for (const x of (await list()).files) await call("DELETE", `/files/takes/${x.id}?t=${now}`);
  assert.equal((await call("PUT", `/files/takes/${T + 9}?t=${T + 9}`, { body: audio })).status, 200, "deleting makes room, and nothing under way is still counted");
  handler = await start({ keepFree: Number.MAX_SAFE_INTEGER });
  assert.equal((await call("PUT", `/files/takes/${T + 10}?t=${T + 10}`, { body: audio })).status, 507);
  assert.equal(kept.coming.size, 0);
});

test("an upload that breaks off leaves nothing", async () => {
  const headers = { ...(await auth()), "Content-Type": "audio/mp4", "Content-Length": 5000 };
  await new Promise((done) => {
    const r = http.request(`${url}${TAKE}?t=${T}`, { method: "PUT", headers });
    r.on("error", () => {}).on("close", done);
    r.write(audio.subarray(0, 1000), () => setTimeout(() => r.destroy(), 100));
  });
  for (let i = 0; i < 50 && (kept.coming.size || onDisk().length); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(onDisk(), []);
  assert.equal(kept.coming.size, 0);
  assert.deepEqual(await list(), { files: [], deleted: [] });
  assert.equal((await call("PUT", `${TAKE}?t=${T}`, { body: audio })).status, 200, "and the next try works");
});

const piece = (from, to, { t = T, size = audio.length, body = audio.subarray(from, to), ...o } = {}) => call("PATCH", `${TAKE}?t=${t}&size=${size}&from=${from}`, { body, headers: { "Content-Type": "audio/mp4" }, ...o });
const said = async (r) => { const x = await r; return [x.status, await x.json()]; };

test("a file sent in pieces: goes on where it stopped, and is there only once it's complete", async () => {
  assert.deepEqual(await said(piece(0, 0)), [200, { status: "part", have: 0 }], "an empty piece asks how much is here");
  assert.deepEqual(await said(piece(0, 2000)), [200, { status: "part", have: 2000 }]);
  assert.deepEqual(await said(piece(0, 2000)), [200, { status: "part", have: 2000 }], "the same piece again");
  assert.deepEqual(await said(piece(3000, 4000)), [200, { status: "part", have: 2000 }], "a gap isn't written");
  assert.deepEqual(await list(), { files: [], deleted: [] });
  assert.equal((await call("GET", TAKE)).status, 404);
  handler = await start(); // the server restarts
  assert.deepEqual(await said(piece(0, 0)), [200, { status: "part", have: 2000 }]);
  assert.deepEqual(await said(piece(0, 0, { sub: "user-2" })), [200, { status: "part", have: 0 }], "someone else's upload is their own");
  assert.deepEqual(await said(piece(1500, 4000)), [200, { status: "part", have: 4000 }], "overlapping");
  assert.deepEqual(await said(piece(4000, 5000, { headers: { "Content-Type": "audio/mp4", "X-File-Meta": encodeURIComponent('{"a":1}') } })), [200, { status: "ok", t: T }]);
  assert.deepEqual(await said(piece(4000, 5000)), [200, { status: "ok", t: T }], "the last piece again, when its answer was lost");
  assert.deepEqual((await list()).files, [{ kind: "takes", id: String(T), t: T, type: "audio/mp4", bytes: 5000, stored: now, meta: { a: 1 } }]);
  assert.ok(Buffer.from(await (await call("GET", TAKE)).arrayBuffer()).equals(audio));
});

test("pieces: a deletion or a newer version takes away what had come", async () => {
  const left = () => onDisk().filter((f) => f.endsWith(".part"));
  await piece(0, 2000);
  assert.equal(left().length, 1);
  await call("DELETE", `${TAKE}?t=${now}`);
  assert.deepEqual(left(), []);
  assert.equal((await piece(2000, 4000)).status, 409);
  assert.deepEqual(left(), []);
  await call("PATCH", "/files/ear/69A?t=100&size=10&from=0", { body: "12345", type: "audio/wav" });
  await call("PUT", "/files/ear/69A?t=200", { body: "new", type: "audio/wav" });
  assert.deepEqual(left(), []);
  assert.equal((await call("PATCH", "/files/ear/69A?t=100&size=10&from=5", { body: "67890", type: "audio/wav" })).status, 409);
});

test("pieces: limits count the whole file, and what has come of others", async () => {
  handler = await start({ maxFile: 6000, maxPerson: 12000 });
  assert.equal((await piece(0, 0, { size: 6001 })).status, 413, "refused before any of it is sent");
  assert.equal((await piece(0, 10, { size: 5 })).status, 400);
  assert.equal((await piece(0, 10, { size: "" })).status, 411);
  assert.equal((await call("PATCH", `${TAKE}?t=${T}&size=5000&from=-1`, { body: "x" })).status, 400);
  assert.equal((await call("PATCH", "/files/takes/12?t=5&size=5&from=0", { body: "x" })).status, 404);
  assert.equal((await piece(0, 0, { headers: { "Content-Type": "text/html" } })).status, 415);
  assert.deepEqual(onDisk(), []);
  assert.equal((await piece(0, 0, { token: {} })).status, 401);
  await call("PUT", `/files/takes/${T + 1}?t=${T + 1}`, { body: audio });
  assert.equal((await piece(0, 4000)).status, 200);
  assert.equal((await call("PUT", `/files/takes/${T + 2}?t=${T + 2}`, { body: audio })).status, 507, "5000 stored, 4000 of another one here");
  assert.equal((await piece(4000, 5000)).status, 200, "its own pieces aren't counted twice");
  assert.equal(kept.coming.size, 0);
  handler = await start();
  assert.equal((await call("PATCH", `/files/takes/${T + 3}?t=${T + 3}&size=9000000&from=0`, { body: Buffer.alloc(1048577) })).status, 413, "one piece is at most 1 MiB");
});

test("many changes to one file at once end with the newest", async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => call("PUT", `/files/ear/69A?t=${((i * 7) % 12) + 1}`, { body: `v${((i * 7) % 12) + 1}`, type: "audio/wav" })));
  assert.equal(await (await call("GET", "/files/ear/69A")).text(), "v12");
  assert.equal(onDisk().filter((f) => f.endsWith(".data")).length, 1);
});

test("start clears old unfinished uploads, not another server's", async () => {
  const old = path.join(dir, ".tmp", "a.part"), fresh = path.join(dir, ".tmp", "b.part");
  fs.writeFileSync(old, "x"); fs.writeFileSync(fresh, "x");
  fs.utimesSync(old, now / 1000 - 90000, now / 1000 - 90000); fs.utimesSync(fresh, now / 1000 - 60, now / 1000 - 60);
  await kept.start();
  assert.deepEqual(fs.readdirSync(path.join(dir, ".tmp")), ["b.part"]);
});

test("without a volume or the page's client there is no /files", async () => {
  const env = { APP_URL: "https://violin.test", OIDC_ISSUER: "https://id.test", MCP_ALLOWED_GROUPS: "a", DATABASE_URL: "x", FILES_DIR: "/files", OIDC_AUDIENCE: "violin" };
  assert.equal(settingsFromEnv(env).filesDir, "/files");
  assert.equal(settingsFromEnv({ ...env, FILES_DIR: "" }).filesDir, "");
  assert.equal(settingsFromEnv({ ...env, OIDC_AUDIENCE: "" }).filesDir, "", "a token without an audience check would open it");
  handler = createApp({ settings: { audiences: [] }, access: {}, store: {}, log: quiet });
  assert.equal((await call("GET", "/files")).status, 404);
});
