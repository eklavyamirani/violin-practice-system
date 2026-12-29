// Recordings of pieces, kept on this device (IndexedDB): the audio next to its analysis in DB.pieces, by the same id.
// Never in the progress document or file. When signed in, mirror.js copies them to the server and the other devices.
(function (root) {
  "use strict";
  const meta = new Map(); // id → { id, bytes, type }, so sizes show without reading the audio
  let db = null, opening = null;
  const open = () => opening || (opening = new Promise((res) => {
    try {
      const r = indexedDB.open("fingerboard-coach-takes", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("audio", { keyPath: "id" }); r.result.createObjectStore("meta", { keyPath: "id" }); };
      r.onerror = r.onblocked = () => res();
      r.onsuccess = () => {
        db = r.result;
        db.onversionchange = () => { db.close(); db = null; };
        const all = db.transaction("meta").objectStore("meta").getAll();
        all.onsuccess = () => { for (const x of all.result) meta.set(x.id, x); res(); };
        all.onerror = () => res();
      };
    } catch (e) { res(); }
  }));
  // One transaction over both stores; resolves true only once the browser has it on disk
  const write = (change) => new Promise((res) => {
    if (!db) return res(false);
    try {
      const t = db.transaction(["audio", "meta"], "readwrite");
      t.oncomplete = () => res(true);
      t.onerror = t.onabort = () => res(false);
      change(t.objectStore("audio"), t.objectStore("meta"));
    } catch (e) { res(false); }
  });
  async function del(ids) {
    if (!ids.length) return true;
    await open();
    const ok = await write((a, m) => { for (const id of ids) { a.delete(id); m.delete(id); } });
    if (ok) for (const id of ids) meta.delete(id);
    return ok;
  }
  root.Takes = {
    open, del,
    ids: () => [...meta.keys()],
    has: (id) => meta.has(id), size: (id) => (meta.get(id) || {}).bytes || 0, total: () => [...meta.values()].reduce((a, x) => a + x.bytes, 0), count: () => meta.size,
    // Stored as bytes, not as a Blob: older Safari versions lose Blobs kept in IndexedDB
    async put(id, blob) {
      await open();
      const buf = await blob.arrayBuffer(), m = { id, bytes: buf.byteLength, type: blob.type };
      const ok = await write((a, s) => { a.put({ id, buf, type: blob.type }); s.put(m); });
      if (ok) meta.set(id, m);
      return ok;
    },
    async get(id) {
      await open();
      if (!db || !meta.has(id)) return null;
      return new Promise((res) => {
        try {
          const r = db.transaction("audio").objectStore("audio").get(id);
          r.onsuccess = () => res(r.result ? new Blob([r.result.buf], { type: r.result.type }) : null);
          r.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    },
    // Delete recordings whose analysis is gone
    prune: (ids) => { const keep = new Set(ids); return del([...meta.keys()].filter((id) => !keep.has(id))); },
  };
})(this);
