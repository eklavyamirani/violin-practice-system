// The player's recordings on the server (DECISIONS.md, 2026-12-28), at APP_URL/files:
//   GET    /files                      -> { files: [{ kind, id, t, type, bytes, stored, meta }], deleted: [{ kind, id, t }] }
//   GET    /files/<kind>/<id>          -> the file
//   PUT    /files/<kind>/<id>?t=<ms>   the file as the body; t is when it was recorded; X-File-Meta: URI-encoded JSON
//   DELETE /files/<kind>/<id>?t=<ms>   t is when it was deleted
// One version per id, and the newest t wins, so a repeated or late request changes nothing. A deletion is kept as a
// record of its own: a device deletes its copy only when it reads one, never because a file isn't here. So a lost
// or restored disk makes devices upload again, not delete.
//
// On disk: <dir>/<hash of iss and sub>/<kind>/<id>.json says what there is and names the data file next to it. It is
// replaced by a rename once the data is on disk, so a file is there completely or not at all.
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MiB = 1024 * 1024, DAY = 86400000;
export const KINDS = {
  takes: { id: /^\d{10,16}$/, types: ["audio/mp4", "audio/webm", "audio/ogg"] }, // piece recordings: takes.js, id = when it was recorded
  ear: { id: /^\d{2,3}[GDAE]$/, types: ["audio/wav"] }, // the player's own notes for the Ear tab: Ear.spotId
};
const KEEP_DELETIONS = 365 * DAY;

export class FileError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class FileStore {
  constructor(dir, { maxFile = 100 * MiB, maxPerson = 5 * 1024 * MiB, keepFree = 10 * 1024 * MiB, now = Date.now, log = console } = {}) {
    Object.assign(this, { dir, maxFile, maxPerson, keepFree, now, log });
    this.locks = new Map(); // person -> the last change queued for them
    this.coming = new Map(); // person -> bytes of the uploads under way
  }

  // Left by uploads that never finished (.part: the nightly backup skips them). A day old, so another copy of this server (a rollout) isn't disturbed.
  async start() {
    const tmp = path.join(this.dir, ".tmp");
    await fs.mkdir(tmp, { recursive: true });
    for (const f of await fs.readdir(tmp)) {
      const p = path.join(tmp, f), st = await fs.stat(p).catch(() => null);
      if (st && st.mtimeMs < this.now() - DAY) await fs.rm(p, { force: true });
    }
  }

  person({ iss, sub }) {
    if (!iss || !sub) throw new FileError(401, "no person");
    return path.join(this.dir, createHash("sha256").update(JSON.stringify([iss, sub])).digest("hex"));
  }
  place(who, kind, id) {
    if (!Object.hasOwn(KINDS, kind) || !KINDS[kind].id.test(id)) throw new FileError(404, "no such file");
    const dir = path.join(this.person(who), kind);
    return { dir, info: path.join(dir, `${id}.json`) };
  }
  time(t) {
    const n = /^\d{1,16}$/.test(t || "") ? Number(t) : 0;
    // A clock set far ahead would win over everything recorded later
    if (!n || n > this.now() + DAY) throw new FileError(400, "t must be a time in ms, not in the future");
    return n;
  }

  async info(file) {
    let text;
    try { text = await fs.readFile(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
    try { return JSON.parse(text); } catch { this.log.error?.(`unreadable ${path.basename(file)}`); return null; }
  }
  async all(who) {
    const out = [];
    for (const kind of Object.keys(KINDS)) {
      const dir = path.join(this.person(who), kind);
      const names = await fs.readdir(dir).catch((e) => { if (e.code === "ENOENT") return []; throw e; });
      for (const f of names) {
        if (!f.endsWith(".json")) continue;
        const x = await this.info(path.join(dir, f));
        if (x) out.push({ kind, id: f.slice(0, -5), ...x });
      }
    }
    return out;
  }
  async list(who) {
    const all = await this.all(who);
    return {
      files: all.filter((x) => !x.deleted).map(({ kind, id, t, type, bytes, stored, meta }) => ({ kind, id, t, type, bytes, stored, meta })),
      deleted: all.filter((x) => x.deleted && x.t > this.now() - KEEP_DELETIONS).map(({ kind, id, t }) => ({ kind, id, t })),
    };
  }

  // One change at a time per person
  async change(who, f) {
    const key = this.person(who), before = this.locks.get(key) || Promise.resolve();
    const mine = before.then(f, f);
    const quiet = mine.catch(() => {});
    this.locks.set(key, quiet);
    try { return await mine; } finally { if (this.locks.get(key) === quiet) this.locks.delete(key); }
  }
  async commit({ dir, info }, value, was) {
    const tmp = path.join(this.dir, ".tmp", `${randomUUID()}.part`);
    const h = await fs.open(tmp, "wx", 0o600);
    try { await h.writeFile(JSON.stringify(value)); await h.sync(); } finally { await h.close(); }
    await fs.rename(tmp, info);
    if (was && was.data && was.data !== value.data) await fs.rm(path.join(dir, was.data), { force: true });
  }
  // What's there already, when a change at time t is too late to count
  late(was, t) {
    if (!was || was.t < t) return null;
    if (was.t === t && !was.deleted) return { status: "ok", t };
    throw new FileError(409, was.deleted ? "deleted" : "newer");
  }

  async put(who, kind, id, { t, type, bytes, meta = null }, body) {
    const at = this.place(who, kind, id), time = this.time(t);
    if (!/^[\w/;=., "+-]{1,100}$/.test(type || "") || !KINDS[kind].types.includes(type.split(";")[0].trim().toLowerCase())) throw new FileError(415, "not a type kept here");
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new FileError(411, "Content-Length needed");
    if (bytes > this.maxFile) throw new FileError(413, "file too large");
    const known = this.late(await this.info(at.info), time);
    if (known) return known;

    const key = this.person(who), coming = this.coming.get(key) || 0;
    this.coming.set(key, coming + bytes); // before the first await, so uploads at the same time count each other
    const tmp = path.join(this.dir, ".tmp", `${randomUUID()}.part`);
    try {
      const used = (await this.all(who)).reduce((a, x) => a + (x.deleted || (x.kind === kind && x.id === id) ? 0 : x.bytes), 0);
      if (used + this.coming.get(key) > this.maxPerson) throw new FileError(507, "your storage is full");
      const disk = await fs.statfs(this.dir);
      if (disk.bavail * disk.bsize - bytes < this.keepFree) throw new FileError(507, "the server's disk is full");
      let n = 0;
      const count = new Transform({ transform(c, _, next) { n += c.length; next(n > bytes ? new FileError(400, "more than Content-Length") : null, c); } });
      await pipeline(body, count, createWriteStream(tmp, { flags: "wx", mode: 0o600, flush: true }));
      if (n !== bytes) throw new FileError(400, "less than Content-Length");
      return await this.change(who, async () => {
        const was = await this.info(at.info), done = this.late(was, time);
        if (done) return done;
        await fs.mkdir(at.dir, { recursive: true, mode: 0o700 });
        const data = `${id}.${time}.data`;
        await fs.rename(tmp, path.join(at.dir, data));
        await this.commit(at, { t: time, type, bytes, stored: this.now(), meta, data }, was);
        return { status: "ok", t: time };
      });
    } finally {
      await fs.rm(tmp, { force: true });
      const left = this.coming.get(key) - bytes;
      if (left > 0) this.coming.set(key, left); else this.coming.delete(key);
    }
  }

  // Also for a file that isn't here: a device may still hold a copy that it hasn't uploaded
  async del(who, kind, id, t) {
    const at = this.place(who, kind, id), time = this.time(t);
    return this.change(who, async () => {
      const was = await this.info(at.info);
      if (was && was.deleted) return { status: "ok", t: was.t };
      if (was && was.t > time) throw new FileError(409, "newer");
      await fs.mkdir(at.dir, { recursive: true, mode: 0o700 });
      await this.commit(at, { t: time, deleted: true }, was);
      return { status: "ok", t: time };
    });
  }

  // → { info, stream }; the data file is opened first, so a change meanwhile can't mix two versions
  async get(who, kind, id) {
    const at = this.place(who, kind, id), info = await this.info(at.info);
    if (!info || info.deleted) throw new FileError(404, "no such file");
    const h = await fs.open(path.join(at.dir, info.data)).catch((e) => { if (e.code === "ENOENT") throw new FileError(404, "no such file"); throw e; });
    return { info, stream: h.createReadStream() };
  }
}

const readMeta = (header) => {
  if (!header) return null;
  try {
    const v = header.length <= 4096 ? JSON.parse(decodeURIComponent(header)) : null;
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {}
  throw new FileError(400, "X-File-Meta must be URI-encoded JSON, at most 4 KB");
};

// who: the verified { iss, sub } of the page's token (PageAccess in auth.mjs)
export async function serveFiles(store, who, req, res) {
  const url = new URL(req.url, "http://x"), parts = url.pathname.split("/").slice(2), t = url.searchParams.get("t");
  const json = (status, v, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }); res.end(JSON.stringify(v)); };
  try {
    if (!parts.length || (parts.length === 1 && !parts[0])) return req.method === "GET" ? json(200, await store.list(who)) : json(405, { error: "method not allowed" }, { Allow: "GET" });
    if (parts.length !== 2) throw new FileError(404, "no such file");
    const [kind, id] = parts;
    if (req.method === "PUT") {
      return json(200, await store.put(who, kind, id, { t, type: req.headers["content-type"], bytes: Number(req.headers["content-length"]), meta: readMeta(req.headers["x-file-meta"]) }, req));
    }
    if (req.method === "DELETE") return json(200, await store.del(who, kind, id, t));
    if (req.method !== "GET") return json(405, { error: "method not allowed" }, { Allow: "GET, PUT, DELETE" });
    const { info, stream } = await store.get(who, kind, id);
    res.writeHead(200, { "Content-Type": info.type, "Content-Length": info.bytes, "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'", "Cache-Control": "private, no-store" });
    await pipeline(stream, res);
  } catch (e) {
    if (!(e instanceof FileError)) throw e;
    if (!res.headersSent) json(e.status, { error: e.message });
  }
}
