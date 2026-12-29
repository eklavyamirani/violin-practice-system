// Recordings of practice runs (DECISIONS.md, 2026-12-29). Every finished run is recorded while signed in. The server has
// them all, for 30 days unless one is preserved. This device knows what there is, but keeps the audio of only the latest
// ones, and of those the server doesn't have yet. The others are fetched when they're played.
// mirror.js calls round() after each sync, with the server's list. id = t = when the run started.
(function (root) {
  "use strict";
  const DAY = 86400000, DAYS = 30, RECENT = 20;

  // ---------- The rules (pure; node test/runs.test.js) ----------
  // An entry: { id, t, sub (whose), meta, bytes, type, kept, want?, sent, audio }
  // kept: preserved, as the server has it; want: what the player asked for since, until the server has it too
  // sent: the server had it at the last round; audio: it's on this device
  const isKept = (x) => (x.want === undefined ? !!x.kept : x.want);
  const goes = (x) => (isKept(x) ? null : x.t + DAYS * DAY); // null: it stays
  const isOver = (x, now) => !isKept(x) && goes(x) <= now;
  const daysLeft = (x, now) => Math.max(0, Math.ceil((goes(x) - now) / DAY));

  // What to do after the server's list. mine: this person's entries; files, deleted: the server's
  // → learn: entries as the server has them; forget: ids that are gone; up: ids to upload; keep: [{ id, kept }] to tell the server
  function plan({ mine, files, deleted, now }) {
    const F = new Map(files.map((f) => [+f.id, f])), D = new Set(deleted.map((d) => +d.id)), M = new Map(mine.map((x) => [x.id, x]));
    const out = { learn: [], forget: [], up: [], keep: [] };
    for (const [id, f] of F) {
      out.learn.push({ id, t: f.t, meta: f.meta || {}, bytes: f.bytes, type: f.type, kept: !!f.kept, sent: true });
      const x = M.get(id);
      if (x && x.want !== undefined && x.want !== !!f.kept) out.keep.push({ id, kept: x.want });
    }
    for (const x of mine) {
      if (F.has(x.id)) continue;
      // The server doesn't have it. Deleted, or its days are over: gone here too. Else this device's copy goes there (again)
      if (D.has(x.id) || !x.audio || isOver(x, now)) out.forget.push(x.id); else out.up.push(x.id);
    }
    out.up.sort((a, b) => b - a); // newest first
    return out;
  }
  // Audio that can leave this device: the server has it, and it isn't one of the latest
  const spare = (mine) => mine.filter((x) => x.audio).sort((a, b) => b.id - a.id).slice(RECENT).filter((x) => x.sent).map((x) => x.id);

  // The first, best and latest recording of each drill that has more than one → Map id → ["first", …]
  const better = (a, b) => (a.meta.score || 0) - (b.meta.score || 0) || (a.meta.bpm || 0) - (b.meta.bpm || 0) || (b.meta.avgAbs || 0) - (a.meta.avgAbs || 0);
  function marks(list) {
    const by = new Map(), out = new Map(), mark = (x, m) => out.set(x.id, [...(out.get(x.id) || []), m]);
    for (const x of list) by.set(x.meta.ex, [...(by.get(x.meta.ex) || []), x]);
    for (const l of by.values()) {
      if (l.length < 2) continue;
      l.sort((a, b) => a.t - b.t);
      mark(l[0], "first"); mark(l.reduce((a, b) => (better(b, a) >= 0 ? b : a)), "best"); mark(l[l.length - 1], "latest");
    }
    return out;
  }

  const api = { DAYS, RECENT, isKept, isOver, daysLeft, plan, spare, marks };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  // ---------- Browser: kept in IndexedDB, the audio apart from the entries ----------
  const all = new Map(); // id → entry
  let db = null, opening = null, listener = () => {};
  const open = () => opening || (opening = new Promise((res) => {
    try {
      const r = indexedDB.open("fingerboard-coach-runs", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("runs", { keyPath: "id" }); r.result.createObjectStore("audio", { keyPath: "id" }); };
      r.onerror = r.onblocked = () => res();
      r.onsuccess = () => {
        db = r.result;
        db.onversionchange = () => { db.close(); db = null; };
        const q = db.transaction("runs").objectStore("runs").getAll();
        q.onsuccess = () => { for (const x of q.result) all.set(x.id, x); res(); };
        q.onerror = () => res();
      };
    } catch (e) { res(); }
  }));
  // One transaction over both stores; resolves true only once the browser has it on disk
  const write = (change) => new Promise((res) => {
    if (!db) return res(false);
    try {
      const t = db.transaction(["runs", "audio"], "readwrite");
      t.oncomplete = () => res(true);
      t.onerror = t.onabort = () => res(false);
      change(t.objectStore("runs"), t.objectStore("audio"));
    } catch (e) { res(false); }
  });
  // entries: whole ones, changed in memory at once so that what happens meanwhile builds on them
  const save = (entries) => { for (const x of entries) all.set(x.id, x); return entries.length ? write((r) => entries.forEach((x) => r.put(x))) : true; };
  const forget = (ids) => { for (const id of ids) all.delete(id); return ids.length ? write((r, a) => ids.forEach((id) => { r.delete(id); a.delete(id); })) : true; };
  const mine = () => { const sub = Sync.person(); return [...all.values()].filter((x) => x.sub === sub); };
  const local = (id) => new Promise((res) => {
    if (!db) return res(null);
    try {
      const r = db.transaction("audio").objectStore("audio").get(id);
      r.onsuccess = () => res(r.result ? new Blob([r.result.buf], { type: r.result.type }) : null);
      r.onerror = () => res(null);
    } catch (e) { res(null); }
  });

  root.Runs = Object.assign(api, {
    open,
    onChange: (f) => { listener = f; },
    get: (id) => all.get(id),
    // This person's recordings, newest first
    list: () => { const now = Date.now(); return mine().filter((x) => !isOver(x, now)).sort((a, b) => b.t - a.t); },
    // A run just played → saved? As bytes, not as a Blob: older Safari versions lose Blobs kept in IndexedDB
    async add({ id, sub, meta, blob }) {
      await open();
      const buf = await blob.arrayBuffer(), x = { id, t: id, sub, meta, bytes: buf.byteLength, type: blob.type, kept: false, sent: false, audio: true };
      if (!(await write((r, a) => { r.put(x); a.put({ id, buf, type: blob.type }); }))) return false;
      all.set(id, x);
      Mirror.changed(); listener();
      return true;
    },
    // The audio: this device's, else the server's. null: it's gone
    async audio(id) {
      await open();
      const x = all.get(id), blob = x && x.audio && (await local(id));
      if (!x || blob) return blob || null;
      const r = await Sync.authed(`files/runs/${id}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`recording: ${r.status}`);
      return new Blob([await r.arrayBuffer()], { type: x.type });
    },
    async preserve(id, on) {
      const x = all.get(id);
      if (!x) return;
      const saved = save([{ ...x, want: on }]);
      Mirror.changed(); listener(); // at once: `all` has it already
      await saved;
    },
    async remove(ids) {
      for (const id of ids) Mirror.removed("runs", id, id);
      const gone = forget(ids);
      listener();
      await gone;
    },
    // For mirror.js: one round with the server. removed(id): deleted here, and the server hasn't heard yet
    async round({ files, deleted, now, each, ask, send, removed }) {
      const p = plan({ mine: mine(), files, deleted, now }), sub = Sync.person();
      // As the server has it now. What the player asked for since the round began stays asked for
      const settle = (id, has) => { const { want, ...x } = { audio: false, ...all.get(id), ...has, id, sub }; return { ...x, sent: true, ...(want === undefined || want === x.kept ? {} : { want }) }; };
      await save(p.learn.filter((x) => !removed(x.id)).map((x) => settle(x.id, x)));
      await forget(p.forget);
      await each(p.keep, async ({ id, kept }) => {
        await ask(`/runs/${id}/kept`, { method: kept ? "PUT" : "DELETE" });
        if (all.has(id)) await save([settle(id, { kept })]);
      });
      await each(p.up, async (id) => {
        const x = all.get(id), blob = x && (await local(id));
        if (!blob) return;
        const kept = isKept(x);
        await send(`/runs/${id}`, { t: x.t, blob, meta: x.meta, kept });
        if (all.has(id)) await save([settle(id, { kept })]);
      });
      const old = spare(mine());
      if (old.length && (await write((r, a) => old.forEach((id) => { r.put({ ...all.get(id), audio: false }); a.delete(id); })))) for (const id of old) all.set(id, { ...all.get(id), audio: false });
      listener();
    },
  });
})(this);
