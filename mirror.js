// Recordings on the server and on every signed-in device (DECISIONS.md, 2026-12-28): piece recordings (takes.js), the
// Ear tab's notes and pages of sheet music (pages.js). Each device keeps them all, so they are there offline; the server
// (platform-kit's, at /files) is where the devices meet. Runs after each sync of the progress, so the server's list and DB.pieces belong together.
// Practice runs (runs.js) go through the same round, by rules of their own: a device doesn't keep them all.
//
// A recording is deleted from a device only when the server says it was deleted, and from the server only when someone
// deleted it or it left the list of pieces. "It isn't there" never deletes anything: a cleared browser gets its
// recordings back, and an emptied server gets them again from the devices.
(function (root) {
  "use strict";
  const DAY = 86400000;

  // ---------- What to do about one kind (pure; node test/mirror.test.js) ----------
  // local: [{ id, t }]; remote: [{ id, t, stored }]; deleted: [{ id, t }]; t = when it was recorded or deleted.
  // wanted(id): is it still in the app's lists? → ids to forget here, download, upload, and drop from the server
  function plan({ local, remote, deleted, wanted = () => true, now }) {
    const index = (l) => new Map(l.map((x) => [String(x.id), x])), L = index(local), R = index(remote), D = index(deleted);
    const out = { forget: [], down: [], up: [], drop: [] };
    for (const [id, x] of L) {
      const r = R.get(id), d = D.get(id);
      if (d && d.t >= x.t) out.forget.push(id);
      else if (wanted(id) && (!r || r.t < x.t)) out.up.push(id);
    }
    for (const [id, r] of R) {
      const x = L.get(id);
      if (wanted(id)) { if (!x || x.t < r.t) out.down.push(r); }
      // Left the list of pieces. A day's wait: the device that recorded it may have sent the list after this one read it
      else if (r.stored < now - DAY) out.drop.push(id);
    }
    out.up.sort((a, b) => L.get(b).t - L.get(a).t); // newest first
    out.down.sort((a, b) => b.t - a.t);
    return out;
  }

  // ---------- The Ear tab's notes as WAV files (16-bit mono) ----------
  function toWav(pcm, rate) {
    const b = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(b), text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    text(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i], true);
    return b;
  }
  // Only what toWav writes → { pcm, rate }, or null
  function fromWav(b) {
    const v = new DataView(b), text = (at, n) => String.fromCharCode(...new Uint8Array(b, at, n));
    if (b.byteLength < 46 || text(0, 4) !== "RIFF" || text(8, 8) !== "WAVEfmt " || v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint16(34, true) !== 16 || text(36, 4) !== "data") return null;
    const n = v.getUint32(40, true) >> 1, pcm = new Int16Array(n);
    if (b.byteLength < 44 + n * 2) return null;
    for (let i = 0; i < n; i++) pcm[i] = v.getInt16(44 + i * 2, true);
    return { pcm, rate: v.getUint32(24, true) };
  }

  const api = { plan, toWav, fromWav };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  // ---------- Browser ----------
  const KEY = "fingerboard-coach.files"; // deletions the server hasn't heard of yet: [{ kind, id, t, sub }]; sub: whose
  const EVERY = 60000; // with nothing changed here, look for other devices' recordings at most this often
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } };
  const write = (l) => { try { l.length ? localStorage.setItem(KEY, JSON.stringify(l)) : localStorage.removeItem(KEY); } catch (e) {} };
  const sameFile = (a, b) => a.kind === b.kind && a.id === b.id, same = (a, b) => sameFile(a, b) && a.sub === b.sub;
  let kinds = {}, state = "wait", listener = () => {}, busy = false, again = false, dirty = true, last = 0;
  const unsaved = new Set(); // downloads this browser had no room for: not again until a reload
  const set = (s) => { state = s; listener(s); };

  class Refused extends Error { constructor(status) { super(`recordings: ${status}`); this.status = status; } }
  async function ask(path, init) {
    const r = await Sync.authed(`files${path}`, init);
    if (!r.ok) throw new Refused(r.status);
    return r;
  }
  // The proxy in front of the server allows a request one minute (app-platform record 0243), so a long recording goes in
  // pieces, each quick enough from 70 kbit/s up. The first is empty: it asks how much an earlier try left there.
  const PIECE = 512 * 1024;
  async function send(path, { t, blob, meta, kept }) {
    const headers = { "Content-Type": blob.type, ...(meta ? { "X-File-Meta": encodeURIComponent(JSON.stringify(meta)) } : {}) };
    const q = `t=${t}${kept ? "&kept=1" : ""}`;
    if (blob.size <= PIECE) { await ask(`${path}?${q}`, { method: "PUT", body: blob, headers }); return; }
    for (let have = 0, n = 0; ; n = PIECE) {
      const r = await (await ask(`${path}?${q}&size=${blob.size}&from=${have}`, { method: "PATCH", body: blob.slice(have, have + n), headers })).json();
      if (r.status === "ok") return;
      if (n && r.have <= have) throw new Refused("pieces lost"); // the next round starts from what is there
      have = r.have;
    }
  }

  async function round() {
    if (busy) return; // what changes here meanwhile sets `again` itself
    if (!dirty && Date.now() - last < EVERY) return;
    busy = true; dirty = false;
    const changed = new Set();
    let left = 0, full = false;
    // One file the server refuses doesn't hold up the others; a lost connection ends the round
    const each = async (list, f) => {
      for (const x of list) {
        try { await f(x); } catch (e) {
          if (!(e instanceof Refused)) throw e;
          if (e.status === 409 || e.status === 404) dirty = true; // changed meanwhile on another device: the next round sees it
          else { left++; if (e.status === 507 || e.status === 413) full = true; }
        }
      }
    };
    try {
      const r = await ask(""), now = Date.parse(r.headers.get("date")) || Date.now(); // the server's clock, as in `stored`
      let { files, deleted } = await r.json();
      set("busy");
      const sub = Sync.person();
      for (const x of read().filter((y) => y.sub === sub)) {
        const url = `/${x.kind}/${x.id}?t=${x.t}`;
        try { await ask(url, { method: "DELETE" }); files = files.filter((f) => !(sameFile(f, x) && f.t <= x.t)); }
        catch (e) { if (!(e instanceof Refused) || ![400, 404, 409].includes(e.status)) throw e; } // 409: recorded again since; 400, 404: nothing the server could have
        write(read().filter((y) => !(same(x, y) && y.t === x.t)));
      }
      for (const [kind, k] of Object.entries(kinds)) {
        await k.open();
        const of = (l) => l.filter((x) => x.kind === kind);
        if (k.round) { await k.round({ files: of(files), deleted: of(deleted), now, each, ask, send, removed: (id) => read().some((y) => same({ kind, id: String(id), sub }, y)) }); continue; }
        const p = plan({ local: k.list(), remote: of(files), deleted: of(deleted), wanted: k.wanted, now });
        for (const id of p.forget) { await k.del(id); changed.add(kind); }
        await each(p.up, async (id) => {
          const x = await k.get(id);
          if (x) await send(`/${kind}/${id}`, x);
        });
        await each(p.down, async (x) => {
          const key = `${kind}/${x.id}/${x.t}`;
          if (unsaved.has(key)) return;
          const buf = await (await ask(`/${kind}/${x.id}`)).arrayBuffer();
          if (read().some((y) => same({ ...x, sub }, y))) return; // deleted here while it was on its way
          if (await k.put(x, buf)) changed.add(kind); else unsaved.add(key);
        });
        await each(p.drop, (id) => ask(`/${kind}/${id}?t=${now}`, { method: "DELETE" }));
      }
      last = Date.now();
      set(full ? "full" : left ? "error" : again ? "wait" : "ok");
    } catch (e) {
      dirty = true;
      // 404: this server keeps no recordings (no volume). They stay on the device, as without an account
      set(!Sync.signedIn() || (e instanceof Refused && e.status === 404) ? "off" : "error");
      if (!(e instanceof Refused)) console.warn("recordings not synced:", e.message);
    } finally {
      busy = false;
      if (again) { again = false; Sync.changed(); }
      for (const kind of changed) kinds[kind].changed();
    }
  }

  root.Mirror = Object.assign(api, {
    // kinds: { <kind>: { open(), round({ files, deleted, now, each, ask, send, removed }) } }, or for a kind that every device keeps
    // { <kind>: { open(), list() → [{ id, t }], wanted(id), get(id) → { t, blob, meta }, put({ id, t, type, meta }, buf) → saved?, del(id), changed() } }
    start(k, onState) { kinds = k; listener = onState; Sync.onSynced(round); },
    // Something was recorded here
    changed() { dirty = true; if (busy) again = true; else if (state === "ok") set("wait"); Sync.changed(); },
    // What other devices did, now rather than with the next sync
    refresh() { dirty = true; Sync.syncNow(); },
    // The player deleted it (recordedAt: its t). Also when this device never had the audio, or is signed out for now
    removed(kind, id, recordedAt = 0) {
      const sub = Sync.person();
      if (!sub) return;
      const x = { kind, id: String(id), t: Math.max(Date.now(), recordedAt + 1), sub }; // a clock set back doesn't undo it
      write([...read().filter((y) => !same(x, y)), x]);
      dirty = true; if (busy) again = true;
      Sync.changed();
    },
    // "off": on this device only; "wait": signed in, not synced yet; "busy", "ok", "error" (some are missing), "full"
    state: () => (Sync.signedIn() ? state : "off"),
  });
})(this);
