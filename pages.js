// Pages of sheet music for the pieces being learned (DB.works): photos and pictures the player adds. Kept on this device
// (IndexedDB), never in the progress document or file; signed in, mirror.js copies them to the server and the other devices.
(function (root) {
  "use strict";
  const LONG = 2400; // pixels on the long side: a printed page stays sharp when it's enlarged, at well under 1 MB
  const all = new Map(); // id → { id, work, bytes }; id: when it was added, in ms
  let db = null, opening = null, listener = () => {};
  const open = () => opening || (opening = new Promise((res) => {
    try {
      const r = indexedDB.open("fingerboard-coach-pages", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("pages", { keyPath: "id" }); r.result.createObjectStore("pictures", { keyPath: "id" }); };
      r.onerror = r.onblocked = () => res();
      r.onsuccess = () => {
        db = r.result;
        db.onversionchange = () => { db.close(); db = null; };
        const q = db.transaction("pages").objectStore("pages").getAll();
        q.onsuccess = () => { for (const x of q.result) all.set(x.id, x); res(); };
        q.onerror = () => res();
      };
    } catch (e) { res(); }
  }));
  // One transaction over both stores; resolves true only once the browser has it on disk
  const write = (change) => new Promise((res) => {
    if (!db) return res(false);
    try {
      const t = db.transaction(["pages", "pictures"], "readwrite");
      t.oncomplete = () => res(true);
      t.onerror = t.onabort = () => res(false);
      change(t.objectStore("pages"), t.objectStore("pictures"));
    } catch (e) { res(false); }
  });

  // Any picture this browser can open → a JPEG no larger than it needs to be. Drawn afresh, so what a photo says about
  // where and when it was taken stays behind. Throws if it isn't a picture.
  async function redraw(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try {
      img.src = url;
      await img.decode();
      const k = Math.min(1, LONG / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // under a PNG's transparent parts
      g.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.88));
      if (!blob) throw new Error("no picture");
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }

  // As bytes, not as a Blob: older Safari versions lose Blobs kept in IndexedDB
  async function put({ id, work }, blob) {
    await open();
    const buf = await blob.arrayBuffer(), x = { id: +id, work: String(work), bytes: buf.byteLength };
    if (!(await write((p, b) => { p.put(x); b.put({ id: x.id, buf, type: blob.type }); }))) return false;
    all.set(x.id, x);
    return true;
  }
  // Out of the list at once, so what is drawn next is without them
  async function forget(ids) {
    for (const id of ids) all.delete(id);
    await open();
    return write((p, b) => { for (const id of ids) { p.delete(id); b.delete(id); } });
  }

  root.Pages = {
    open, put,
    onChange: (f) => { listener = f; },
    changed: () => listener(),
    list: () => [...all.values()],
    has: (id) => all.has(id),
    // A piece's pages, in the order they were added
    of: (work) => [...all.values()].filter((x) => x.work === String(work)).sort((a, b) => a.id - b.id),
    async picture(id) {
      await open();
      if (!db || !all.has(id)) return null;
      return new Promise((res) => {
        try {
          const r = db.transaction("pictures").objectStore("pictures").get(id);
          r.onsuccess = () => res(r.result ? new Blob([r.result.buf], { type: r.result.type }) : null);
          r.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    },
    // → "" or what went wrong
    async add(work, file) {
      let blob;
      try { blob = await redraw(file); } catch (e) { return `“${file.name}” isn't a picture this browser can open.`; }
      await open();
      let id = Date.now();
      while (all.has(id)) id++;
      if (!(await put({ id, work }, blob))) return "There's no room for it on this device.";
      Mirror.changed(); listener();
      return "";
    },
    async remove(ids) {
      for (const id of ids) Mirror.removed("pages", id, id);
      const gone = forget(ids);
      listener();
      await gone;
    },
    forget, // on this device only: deleted on another one
  };
})(this);
