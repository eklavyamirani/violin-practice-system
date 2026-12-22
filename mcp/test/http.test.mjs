// The endpoint end to end over HTTP: a stand-in Pocket ID (discovery, JWKS, userinfo), the real
// server with a stub store, and the SDK's own MCP client.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../server.mjs";
import { AccessCheck } from "../auth.mjs";
import { fixture } from "./fixture.mjs";

const listen = (handler) => new Promise((ok) => { const s = http.createServer(handler).listen(0, "127.0.0.1", () => ok(s)); });
const base = (s) => `http://127.0.0.1:${s.address().port}`;
const quiet = { info() {}, warn() {}, error() {} };

let idp, app, issuer, appUrl, keys, reads, saved, docs;
const users = { "user-1": ["platform-admins"], "user-2": ["platform-users"] };

test.before(async () => {
  keys = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  idp = await listen((req, res) => {
    const json = (v) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    if (req.url === "/.well-known/openid-configuration") return json({ issuer, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo` });
    if (req.url === "/jwks") return json({ keys: [jwk] });
    if (req.url === "/userinfo") {
      const sub = JSON.parse(Buffer.from((req.headers.authorization || "").split(".")[1] || "", "base64url").toString() || "{}").sub;
      return json({ sub, groups: users[sub] || [] });
    }
    res.writeHead(404).end();
  });
  issuer = base(idp);
  reads = [];
  saved = []; docs = {};
  const store = {
    read: async (who) => { reads.push(who); return { doc: docs[who.sub] || fixture(), version: 3 }; },
    update: async (who, change) => { reads.push(who); const out = await change(docs[who.sub] || fixture()); if (out.doc) { docs[who.sub] = out.doc; saved.push(who); } return out.result; },
  };
  let settings;
  app = await listen((req, res) => handler(req, res));
  appUrl = base(app);
  settings = { resource: `${appUrl}/mcp`, issuer, allowedGroups: ["platform-admins"], audiences: [`${appUrl}/mcp`], metadataUrl: `${appUrl}/.well-known/oauth-protected-resource/mcp` };
  const handler = createApp({ settings, access: new AccessCheck(settings, { log: quiet }), store, log: quiet });
});
test.after(() => { idp.close(); app.close(); });

const token = (claims = {}, opts = {}) => new SignJWT({ ...claims })
  .setProtectedHeader({ alg: "RS256", kid: "k1" })
  .setIssuer(opts.iss || issuer).setSubject(opts.sub || "user-1").setAudience(opts.aud || `${appUrl}/mcp`)
  .setIssuedAt().setExpirationTime(opts.exp || "5m").sign(keys.privateKey);

const post = (auth) => fetch(`${appUrl}/mcp`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});

test("the resource metadata names the resource and Pocket ID", async () => {
  const r = await fetch(`${appUrl}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(r.status, 200);
  const m = await r.json();
  assert.equal(m.resource, `${appUrl}/mcp`);
  assert.deepEqual(m.authorization_servers, [issuer]);
});

test("no token: 401 that points to the metadata", async () => {
  const r = await post();
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), `Bearer resource_metadata="${appUrl}/.well-known/oauth-protected-resource/mcp"`);
});

test("refused: the page's own token, another issuer, an expired token, a user outside the group", async () => {
  const cases = [
    await token({}, { aud: "violin" }),
    await token({}, { iss: "https://elsewhere.example" }),
    await token({}, { exp: Math.floor(Date.now() / 1000) - 60 }),
    await token({}, { sub: "user-2" }),
  ];
  for (const t of cases) {
    const r = await post(`Bearer ${t}`);
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate"), /error="invalid_token"/);
  }
  assert.equal(reads.length, 0, "no refused call reached the store");
});

test("only POST", async () => {
  const r = await fetch(`${appUrl}/mcp`, { headers: { Authorization: `Bearer ${await token()}` } });
  assert.equal(r.status, 405);
});

test("a member of the group lists and calls the tools, reading only their own progress", async () => {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${appUrl}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${await token()}` } } }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["add_drills", "add_piece", "find_music", "get_coach_notes", "get_drill_report", "get_ear_training", "get_formats", "get_my_pieces", "get_note_history",
    "get_overview", "get_piece_reports", "get_practice_log", "get_practice_plan", "get_recent_sessions", "list_drills", "set_practice_plan"]);
  assert.deepEqual(tools.filter((t) => t.annotations.readOnlyHint !== true).map((t) => t.name).sort(), ["add_drills", "add_piece", "set_practice_plan"], "every other tool is read-only");
  assert.deepEqual(tools.filter((t) => t.annotations.openWorldHint).map((t) => t.name), ["find_music"], "only the search leaves the server");
  const both = await client.callTool({ name: "find_music", arguments: {} });
  assert.equal(both.isError, true);

  const res = await client.callTool({ name: "get_drill_report", arguments: { drill: "bb approach" } });
  const report = JSON.parse(res.content[0].text);
  assert.equal(report.found, true);
  assert.equal(report.runs.length, 3);
  assert.deepEqual(reads.at(-1), { iss: issuer, sub: "user-1", groups: ["platform-admins"] });

  const bad = await client.callTool({ name: "get_note_history", arguments: { note: "Bb4", string: "X" } });
  assert.equal(bad.isError, true);
  await client.close();
});

test("add_drills saves to the caller's own progress, and a refused drill saves nothing", async () => {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${appUrl}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${await token()}` } } }));
  const drill = { title: "Open strings", notes: [{ note: "G3", string: "G", finger: 0 }, { note: "D4", string: "D", finger: 0 }] };
  const ok = await client.callTool({ name: "add_drills", arguments: { text: JSON.stringify(drill) } });
  assert.ok(!ok.isError);
  assert.deepEqual(JSON.parse(ok.content[0].text).added, ["Open strings"]);
  assert.deepEqual(saved.at(-1), { iss: issuer, sub: "user-1", groups: ["platform-admins"] });
  const list = JSON.parse((await client.callTool({ name: "list_drills", arguments: {} })).content[0].text);
  assert.ok(list.myDrills.some((d) => d.title === "Open strings"), "a later read sees it");

  const n = saved.length;
  const bad = await client.callTool({ name: "add_drills", arguments: { text: JSON.stringify({ title: "x", notes: [] }) } });
  assert.equal(bad.isError, true);
  assert.equal(saved.length, n);
  await client.close();
});

test("someone outside the group cannot add drills", async () => {
  const n = saved.length;
  const r = await fetch(`${appUrl}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${await token({}, { sub: "user-2" })}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_drills", arguments: { text: "{}" } } }) });
  assert.equal(r.status, 401);
  assert.equal(saved.length, n);
});
