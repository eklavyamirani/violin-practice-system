// Pieces being learned (DB.works): a piece in order, as short passages, each with its drills. The drills themselves live
// in My drills (DB.custom), so medals, reports and the practice log work as they do for any imported drill; a piece
// only holds their titles. Claude writes one with the connector's add_piece, or the app makes one from a score file (score.js).
// "Piece reports" (DB.pieces, piece.js) are recordings, not these.
// Pure logic. Works in the browser (window.Works) and in Node (module.exports) for testing.
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const DrillIO = node ? require("./drills.js") : root.DrillIO;
  const FORMAT = "fingerboard-coach/piece@1";
  const LIMITS = { title: 80, composer: 80, key: 30, goal: 200, source: 300, passages: 60, drills: 8, passage: 60, bars: 40 };
  // A part joined from several passages: about two pages of music
  const PART = { notes: 600, expanded: 400 };
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const drillId = (title) => "c-" + DrillIO.slug(title);

  // text → { work, drills, errors, warnings }. known: titles already in My drills, which a passage may name instead of
  // writing the drill out.
  function parseImport(text, { known = [] } = {}) {
    const j = DrillIO.extractJSON(String(text || "")), errors = [], warnings = [];
    if (j.error) return { work: null, drills: [], errors: [j.error], warnings };
    const p = j.value, err = (path, msg) => errors.push(`${path}: ${msg}`);
    if (!isObj(p)) return { work: null, drills: [], errors: ["piece: expected a piece object."], warnings };
    if (p.format === DrillIO.FORMAT) return { work: null, drills: [], errors: ["That's a drill, not a piece. Import it on the My drills tab."], warnings };
    if (p.format !== undefined && p.format !== FORMAT) warnings.push(`format: expected "${FORMAT}".`);
    const out = {}, drills = [], byId = new Map(known.map((t) => [drillId(t), t]));
    const words = (o, k, to, where, required) => {
      const v = o[k];
      if (v === undefined || v === null || v === "") { if (required) err(where, "required."); return; }
      if (typeof v !== "string" || !v.trim() || v.length > LIMITS[to]) err(where, `text of at most ${LIMITS[to]} characters.`);
      else return v.trim();
    };
    for (const k of ["title", "composer", "key", "goal", "source"]) { const v = words(p, k, k, k, k === "title"); if (v) out[k] = v; }
    if (!Array.isArray(p.passages) || !p.passages.length || p.passages.length > LIMITS.passages) {
      err("passages", `1 to ${LIMITS.passages} passages, in the order they come in the piece.`);
      return { work: null, drills: [], errors, warnings };
    }
    const used = new Set(), ids = new Set();
    out.passages = p.passages.map((x, i) => {
      const at = `passages[${i}]`;
      if (!isObj(x)) { err(at, "expected a passage object."); return null; }
      const title = words(x, "title", "passage", `${at}.title`, true), bars = words(x, "bars", "bars", `${at}.bars`), goal = words(x, "goal", "goal", `${at}.goal`);
      if (!Array.isArray(x.drills) || !x.drills.length || x.drills.length > LIMITS.drills) { err(`${at}.drills`, `1 to ${LIMITS.drills} drills; the first is the passage as written.`); return null; }
      const titles = x.drills.map((d, k) => {
        const where = `${at}.drills[${k}]`;
        let t;
        if (typeof d === "string") {
          t = d.trim();
          if (!known.includes(t)) { err(where, `"${t}" isn't in My drills. Write the drill out, or use an existing drill's exact title.`); return null; }
        } else {
          const r = DrillIO.validateDrill(d, where);
          errors.push(...r.errors); warnings.push(...r.warnings);
          if (r.errors.length) return null;
          const drill = DrillIO.parseImport(JSON.stringify(d)).drills[0], same = byId.get(drillId(drill.title));
          t = drill.title;
          // Drills are told apart by the first 40 letters and digits of their title
          if (same && same !== t) { err(`${where}.title`, `too close to "${same}": make their first 40 characters differ.`); return null; }
          byId.set(drillId(t), t);
          drills.push(drill);
        }
        if (used.has(t)) { err(where, `"${t}" is used twice in this piece.`); return null; }
        used.add(t);
        return t;
      });
      const base = DrillIO.slug([bars, title].filter(Boolean).join(" ") || String(i + 1));
      let id = base; for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
      ids.add(id);
      return { id, title, ...(bars ? { bars } : {}), ...(goal ? { goal } : {}), drills: titles };
    });
    return errors.length ? { work: null, drills: [], errors, warnings } : { work: out, drills, errors, warnings };
  }

  const same = (a, b) => a.title.toLowerCase() === b.title.toLowerCase() && (a.composer || "").toLowerCase() === (b.composer || "").toLowerCase();
  // Save a parsed piece into a progress document (the app's DB, or the synced copy on the server), changing it in place.
  // The same title and composer replaces the piece; its drills' medals and history stay, as My drills → Import keeps them.
  function install(doc, { work, drills }, now) {
    if (!Array.isArray(doc.works)) doc.works = [];
    if (!Array.isArray(doc.custom)) doc.custom = [];
    if (!isObj(doc.customMeta)) doc.customMeta = {};
    for (const d of drills) {
      const i = doc.custom.findIndex((c) => c && c.title === d.title);
      if (i >= 0) doc.custom[i] = d; else doc.custom.push(d);
      doc.customMeta[d.title] = { added: (doc.customMeta[d.title] || {}).added || now, updated: now };
    }
    const i = doc.works.findIndex((w) => same(w, work)), old = doc.works[i];
    const w = { id: old ? old.id : now, ...work, added: old ? old.added : now, updated: now };
    if (old) doc.works[i] = w; else doc.works.push(w);
    return { work: w, replaced: !!old };
  }

  // ---------- Where a piece stands ----------
  // rec(title) → the drill's record (DB.ex: { best, runs, rhythm, tempo }) or undefined.
  // Per passage: "new" (nothing played), "working", or "clean" (every drill has a medal), its lowest medal, and the
  // fastest tempo the passage itself (its first drill) was passed at.
  function progress(work, rec) {
    const passages = work.passages.map((p) => {
      const rs = p.drills.map((t) => rec(t) || {}), best = Math.min(...rs.map((r) => r.best || 0)), runs = rs.reduce((a, r) => a + (r.runs || 0), 0);
      const first = rs[0], bpm = Math.max(0, (first.rhythm || {}).best || 0, ...Object.values(first.tempo || {}).map((l) => l.best || 0));
      return { id: p.id, status: best >= 1 ? "clean" : runs ? "working" : "new", medal: best, runs, ...(bpm ? { bpm } : {}) };
    });
    return { passages, clean: passages.filter((p) => p.status === "clean").length, total: passages.length };
  }

  // A short session on one passage: play it, fix one spot, play it again. Worked out from what was played today, so it
  // needs no state of its own. runs: today's runs [{ t, title }]; fixes: today's fixes [{ t }]. → { step: 1–4, done } (4 = all done)
  function session(passage, runs, fixes) {
    const whole = passage.drills[0], own = runs.filter((r) => passage.drills.includes(r.title)).sort((a, b) => a.t - b.t);
    const first = own.find((r) => r.title === whole);
    if (!first) return { step: 1, done: [false, false, false] };
    const spots = [...own.filter((r) => r.title !== whole && r.t > first.t), ...fixes.filter((f) => f.t > first.t)].map((x) => x.t);
    // With no other drill and nothing to fix, a second and a third run through are the work
    const plain = own.filter((r) => r.title === whole && r.t > first.t);
    const spotAt = spots.length ? Math.min(...spots) : plain.length >= 2 ? plain[0].t : null;
    if (spotAt === null) return { step: 2, done: [true, false, false] };
    const again = plain.some((r) => r.t > spotAt);
    return { step: again ? 4 : 3, done: [true, true, again] };
  }

  // ---------- Several passages as one part ----------
  const EPS = 1e-6, RANGE = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/;
  // Every place a passage comes in the piece, in playing order: "1–4, 19–22" is two. When a passage has no bar numbers,
  // or they don't run through the piece (movements that each start at bar 1): every passage once, in the piece's order.
  // → [{ key, label, title, passage (its index), from, to }]
  function places(work) {
    const list = work.passages.map((p, i) => (p.bars || "").split(",").map((t) => t.trim()).filter(Boolean).map((t) => {
      const m = t.match(RANGE);
      return m && { key: t, label: t, title: p.title, passage: i, from: +m[1], to: +(m[2] || m[1]) };
    }));
    const numbered = list.every((l) => l.length && l.every(Boolean)) && list.every((l, i) => !i || l[0].from >= list[i - 1][0].from);
    if (numbered) return list.flat().sort((a, b) => a.from - b.from);
    return work.passages.map((p, i) => ({ key: p.id || String(i), label: p.bars || p.title, title: p.title, passage: i }));
  }

  // "Bars 1–8, 19–22": neighbours run together; without bar numbers, the passages' names
  function partName(picks) {
    if (!picks.every((p) => p.from)) return picks.map((p) => p.label).join(" + ");
    const runs = [];
    for (const p of picks) { const z = runs[runs.length - 1]; if (z && p.from === z[1] + 1) z[1] = p.to; else runs.push([p.from, p.to]); }
    return `Bar${runs.length > 1 || runs[0][0] !== runs[0][1] ? "s" : ""} ${runs.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(", ")}`;
  }

  const metreOf = (d) => `${d.beatsPerBar || 4}/${d.beatUnit || 4}`;
  const lenOf = (n) => Math.round((n.rest || n.beats) * 12) / 12;
  const sum = (ns) => ns.reduce((a, n) => a + lenOf(n), 0);
  // The notes that fill the last `beats` of a list, or null when none starts there
  function tail(notes, beats) {
    let i = notes.length, left = beats;
    while (i > 0 && left > EPS) left -= lenOf(notes[--i]);
    return Math.abs(left) < EPS ? notes.slice(i) : null;
  }
  const pitch = (n) => (n.rest ? "rest" : DrillIO.parseNote(n.note).midi);

  // Passages as written, one after the other, as one long rhythm drill. A pickup that the passage before already ends
  // with is played once; passages that don't follow each other start on the next bar line, after rests. Where they do
  // follow each other and the bar before is already full, that bar goes as it is written, without the pickup (music that
  // comes back, but runs straight on this time).
  // items: [{ pick (from places), drill }]; o: title, key, bpm. → { drill, parts: [{ pick, from, to }] (notes, rests not
  // counted) } or { error }
  function join(items, o) {
    if (items.some(({ drill: d }) => !d.notes.some((n) => n.beats))) return { error: "Only passages with a written rhythm can be joined." };
    const metre = metreOf(items[0].drill), bar = items[0].drill.beatsPerBar || 4;
    if (items.some(({ drill: d }) => metreOf(d) !== metre)) return { error: "Only passages in the same metre can be joined." };
    const notes = [], starts = [];
    let end = 0; // where the notes so far end, in beats from the first downbeat
    for (const [i, { pick, drill: d }] of items.entries()) {
      const own = Array.from({ length: d.repeat || 1 }, () => d.notes).flat(), up = Math.round((d.pickup || 0) * 12) / 12, before = i ? items[i - 1].pick : null;
      if (!before) end = -up;
      else {
        let lead = up;
        const mine = up ? tail(notes, up) : null, head = [];
        for (let left = up; left > EPS;) { head.push(own[head.length]); left -= lenOf(head[head.length - 1]); }
        if (mine && mine.length === head.length && mine.every((n, i) => pitch(n) === pitch(head[i]) && Math.abs(lenOf(n) - lenOf(head[i])) < EPS)) { notes.length -= mine.length; end -= up; }
        else if (up && pick.from && pick.from === before.to + 1 && Math.abs(end / bar - Math.round(end / bar)) < EPS) { own.splice(0, head.length); lead = 0; }
        const over = (((end + lead) % bar) + bar) % bar;
        for (let gap = over > EPS && bar - over > EPS ? bar - over : 0; gap > EPS; gap -= 8) { const rest = Math.min(8, gap); notes.push({ rest }); end += rest; }
      }
      starts.push(notes.length);
      notes.push(...own);
      end += sum(own);
    }
    const f = items[0].drill, drill = { format: DrillIO.FORMAT, title: o.title, ...(o.key ? { key: o.key } : {}), ...(f.drone ? { drone: f.drone } : {}), notes, beatsPerBar: bar,
      ...(f.beatUnit === 8 ? { beatUnit: 8 } : {}), ...(f.pickup ? { pickup: f.pickup } : {}), bpm: o.bpm };
    const r = DrillIO.validateDrill(drill, "part", PART);
    if (r.errors.length) return { error: r.seq && r.seq.length > PART.expanded || notes.length > PART.notes ? `That's more than ${PART.expanded} notes in one go. Take fewer passages.` : r.errors[0] };
    const count = (k) => notes.slice(0, k).filter((n) => !n.rest).length;
    return { drill, parts: items.map(({ pick }, i) => ({ pick, from: count(starts[i]), to: i + 1 < starts.length ? count(starts[i + 1]) : r.seq.length })) };
  }

  const FORMAT_DOC = `# Fingerboard Coach piece format (v1)

A piece the player is learning, cut into short passages in order. It becomes their home view: a map of the passages, what's next, and a short session (play the passage, fix one spot, play it again).

- format: "${FORMAT}" (recommended)
- title (required, ≤ ${LIMITS.title} chars), e.g. "Concertino in D, 1st movement". One piece per movement works best. The same title and composer replaces the piece; medals stay.
- composer, key (e.g. "D major"), goal (≤ ${LIMITS.goal} chars), source (≤ ${LIMITS.source}: where the music is, e.g. a link or edition): optional.
- passages (required, 1–${LIMITS.passages}), in the order they come in the piece. Each has:
  - title (required, ≤ ${LIMITS.passage} chars): what the player would call it, e.g. "Opening" or "The shift to 3rd".
  - bars (optional, ≤ ${LIMITS.bars} chars), e.g. "1–4". Music that comes back is one passage with every place it comes: "1–4, 19–22". The app joins passages into longer parts by these numbers. goal (optional): what to listen for.
  - drills (required, 1–${LIMITS.drills}): drills in the drill format, or exact titles of drills already in My drills. The FIRST is the passage as written: a rhythm drill (beats on every note) with the edition's fingering. The rest, if any, take its hard spots apart: a shift, a string crossing, a scale in its key.
- Drill titles are shared across the whole app, and their first 40 characters must differ, so start them with a short name for the piece: "Concertino 3 · bars 9–12".

## Writing a good piece
- 2–8 bars per passage, so a run takes under a minute. Overlap by a note where the joins are hard.
- When a phrase starts before the bar line, start its passage with that pickup (the drill format's pickup), not with the downbeat. The passage before may end with the same notes: joined, they're played once.
- Only write notes you can read from the player's own music. If a bar, a fingering or a bowing isn't legible, ask; never fill it in from memory.
- Add scales only where a passage needs them (its key, its shift), as an extra drill in that passage.
- Leave out drills for passages that are already easy; one drill, the passage itself, is enough.

Example:
{ "format": "${FORMAT}", "title": "Minuet", "composer": "Anon.", "key": "D major",
  "passages": [ { "title": "Opening", "bars": "1–2", "goal": "C♯ right under the D.",
    "drills": [ { "title": "Minuet 1 · bars 1–2", "key": "D major", "bpm": 60, "beatsPerBar": 3, "notes": [
      { "note": "D5", "string": "A", "finger": 3, "position": 1, "beats": 1 },
      { "note": "C#5", "string": "A", "finger": 2, "position": 1, "beats": 1 },
      { "note": "B4", "string": "A", "finger": 1, "position": 1, "beats": 1 },
      { "note": "A4", "string": "A", "finger": 0, "beats": 3 } ] } ] } ] }
`;

  const api = { FORMAT, FORMAT_DOC, LIMITS, drillId, parseImport, install, progress, session, places, partName, join, metreOf, PART };
  if (node) module.exports = api;
  else root.Works = api;
})(this);
