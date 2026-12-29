// Fingerboard Coach's MCP server for Claude (DECISIONS.md, 2026-12-12): Streamable HTTP,
// stateless, at APP_URL/mcp. Sign-in is OAuth 2.1 through the platform's Pocket ID, which
// Claude finds from the RFC 9728 metadata named in each 401 (app-platform record 0193).
// It also keeps the player's recordings for the page, at APP_URL/files (files.mjs).
import http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AccessCheck, AuthError, PageAccess } from "./auth.mjs";
import { FileStore, serveFiles } from "./files.mjs";
import { buildServer } from "./mcp.mjs";
import { FILES_PATH, MCP_PATH, METADATA_PATH, settingsFromEnv } from "./settings.mjs";
import { StateStore } from "./store.mjs";

const MAX_BODY = 1024 * 1024;

function send(res, status, body, headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": typeof body === "string" ? "text/plain" : "application/json", "Cache-Control": "no-store", ...headers });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "null")); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
    req.on("error", reject);
  });
}

// settings: settingsFromEnv(); access: AccessCheck; store: { read({iss, sub}) };
// files: { access: PageAccess, store: FileStore }, or none: then /files is a 404 and the page keeps recordings on the device
export function createApp({ settings, access, store, files = null, log = console }) {
  const metadata = {
    resource: settings.resource,
    authorization_servers: [settings.issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "profile", "email", "groups"],
    resource_name: "Fingerboard Coach",
  };
  const challenge = (error) => `Bearer resource_metadata="${settings.metadataUrl}"${error ? `, error="invalid_token"` : ""}`;

  return async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    try {
      if (path === "/health") return send(res, 200, "ok\n");
      if (path === METADATA_PATH || path === "/.well-known/oauth-protected-resource") {
        if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "method not allowed\n", { Allow: "GET" });
        return send(res, 200, metadata);
      }
      if (files && (path === FILES_PATH || path.startsWith(FILES_PATH + "/"))) {
        let person;
        try {
          person = await files.access.verify(req.headers.authorization);
        } catch (e) {
          if (!(e instanceof AuthError)) log.error?.("files auth error", e);
          return send(res, 401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
        }
        return await serveFiles(files.store, person, req, res);
      }
      if (path !== MCP_PATH) return send(res, 404, "not found\n");

      let who;
      try {
        who = await access.verify(req.headers.authorization);
      } catch (e) {
        if (!(e instanceof AuthError)) log.error?.("MCP auth error", e);
        return send(res, 401, { error: "unauthorized" }, { "WWW-Authenticate": challenge(!!req.headers.authorization) });
      }
      // Stateless: every request is a POST carrying its own JSON-RPC message(s).
      if (req.method !== "POST") return send(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { Allow: "POST" });

      const body = await readJson(req);
      const server = buildServer({ loadDoc: async () => (await store.read(who)).doc, updateDoc: (change) => store.update(who, change) });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (e.code === "ERR_STREAM_PREMATURE_CLOSE" || e.code === "ECONNRESET") return res.destroy(); // the other side left
      log.error?.("request failed", e);
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "internal error" });
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const settings = settingsFromEnv();
  if (settings.missing) {
    // Fail closed: without its settings this server answers only /health and 404s the rest.
    console.warn(`MCP disabled: ${settings.missing.join(", ")} not set`);
    http.createServer((req, res) => (new URL(req.url, "http://x").pathname === "/health" ? send(res, 200, "ok\n") : send(res, 404, "not found\n"))).listen(Number(process.env.PORT) || 8080);
  } else {
    const store = new StateStore(settings.databaseUrl);
    let files = null;
    if (settings.filesDir) {
      const kept = new FileStore(settings.filesDir);
      try { await kept.start(); files = { access: new PageAccess(settings), store: kept }; } catch (e) { console.error(`recordings disabled: ${settings.filesDir} can't be used`, e); }
    }
    const app = createApp({ settings, access: new AccessCheck(settings), store, files });
    const server = http.createServer(app).listen(settings.port, () => console.log(`MCP at ${settings.resource} (port ${settings.port}, TZ ${process.env.TZ || "UTC"})`));
    const stop = () => server.close(() => store.end().finally(() => process.exit(0)));
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  }
}
