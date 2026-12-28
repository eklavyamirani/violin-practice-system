// Reads a score file (MusicXML, compressed .mxl, or MIDI) into a piece to learn (works.js): the melody of one part, cut into
// passages, each a rhythm drill with a playable violin fingering. Everything happens on the device; the file isn't sent anywhere.
// Works in the browser (window.Score) and in Node (module.exports) for testing.
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const LETTERS = "CDEFGAB", PC = [0, 2, 4, 5, 7, 9, 11];
  const OPEN = { G: 55, D: 62, A: 69, E: 76 }, OPEN_DIATONIC = { G: 25, D: 29, A: 33, E: 37 }, STRINGS = ["G", "D", "A", "E"];
  const EPS = 1e-4;
  class ScoreError extends Error {}

  // ---------- XML, just enough for MusicXML ----------
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const unescape = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
  function parseXML(text) {
    const doc = { name: "", attrs: {}, kids: [], text: "" }, stack = [doc];
    const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>[]*(?:\[[\s\S]*?\])?[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    for (let m; (m = re.exec(text)); ) {
      const top = stack[stack.length - 1];
      if (m[1] !== undefined) top.text += m[1];
      else if (m[2]) { if (stack.length < 2 || top.name !== m[2]) throw new ScoreError("The file's XML is damaged."); stack.pop(); }
      else if (m[3]) {
        const el = { name: m[3], attrs: {}, kids: [], text: "" };
        for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1]] = unescape(a[2] ?? a[3]);
        top.kids.push(el);
        if (!m[5]) stack.push(el);
      } else if (m[6]) top.text += unescape(m[6]);
    }
    if (stack.length !== 1) throw new ScoreError("The file's XML is cut short.");
    return doc;
  }
  const kid = (el, name) => el && el.kids.find((k) => k.name === name);
  const kidsOf = (el, name) => (el ? el.kids.filter((k) => k.name === name) : []);
  const deep = (el, ...names) => names.reduce((e, n) => kid(e, n), el);
  const str = (el) => (el ? el.text.trim() : "");
  const num = (el, d) => (el && str(el) !== "" && isFinite(+str(el)) ? +str(el) : d);

  // A part: { name, notes: [{ midi, letter, acc, oct, start, dur, string?, finger? }], bars: [{ n, start, len, beats, unit, fifths, minor }] },
  // times in quarter notes; slur: in the same bow as the next note. One voice, the top note of a chord; tied notes are one
  // note; grace notes are left out.
  function readMusicXML(text) {
    const score = kid(parseXML(text), "score-partwise");
    if (!score) throw new ScoreError(/<score-timewise/.test(text) ? "This is a “timewise” MusicXML file. Export it again as partwise MusicXML." : "This isn't a MusicXML score.");
    const names = new Map(kidsOf(kid(score, "part-list"), "score-part").map((p) => [p.attrs.id, str(kid(p, "part-name"))]));
    let tempo = null;
    const parts = kidsOf(score, "part").map((part, pi) => {
      const notes = [], bars = [];
      let div = 1, t = 0, beats = 4, unit = 4, fifths = 0, minor = false, voice = null, chordsCut = 0, grace = 0;
      const open = new Set(); // slurs that have started and not ended, by their number
      for (const [mi, me] of kidsOf(part, "measure").entries()) {
        const start = t;
        let end = t, last = null;
        for (const el of me.kids) {
          if (el.name === "attributes") {
            div = num(kid(el, "divisions"), div);
            const time = kid(el, "time"), key = kid(el, "key");
            if (time) { beats = num(kid(time, "beats"), beats); unit = num(kid(time, "beat-type"), unit); }
            if (key) { fifths = num(kid(key, "fifths"), fifths); minor = str(kid(key, "mode")) === "minor"; }
          } else if (el.name === "backup") t -= num(kid(el, "duration"), 0) / div;
          else if (el.name === "forward") { t += num(kid(el, "duration"), 0) / div; end = Math.max(end, t); }
          else if (el.name === "direction" || el.name === "sound") {
            const s = el.name === "sound" ? el : kid(el, "sound");
            if (tempo === null && s && +s.attrs.tempo > 0) tempo = +s.attrs.tempo;
          } else if (el.name === "note") {
            if (kid(el, "grace")) { grace++; continue; }
            const dur = num(kid(el, "duration"), 0) / div, chord = !!kid(el, "chord"), v = str(kid(el, "voice")) || "1", at = chord && last ? last.at : t;
            if (!chord) { t += dur; end = Math.max(end, t); }
            const pitch = kid(el, "pitch");
            if (!pitch) { if (!chord) last = null; continue; }
            if (voice === null) voice = v;
            if (v !== voice) continue;
            const letter = LETTERS.indexOf(str(kid(pitch, "step"))), acc = Math.round(num(kid(pitch, "alter"), 0)), oct = num(kid(pitch, "octave"), 4);
            const tech = deep(el, "notations", "technical"), f = str(kid(tech, "fingering")), s = num(kid(tech, "string"), 0);
            const n = { midi: (oct + 1) * 12 + PC[letter] + acc, letter, acc, oct, start: at, dur,
              ...(/^[0-4]$/.test(f) ? { finger: f } : kid(tech, "open-string") ? { finger: "0" } : {}), ...(s >= 1 && s <= 4 ? { string: "EADG"[s - 1] } : {}) };
            for (const x of kidsOf(el, "notations").flatMap((y) => kidsOf(y, "slur"))) { const k = x.attrs.number || "1"; if (x.attrs.type === "start") open.add(k); else if (x.attrs.type === "stop") open.delete(k); }
            const slur = open.size > 0;
            if (chord && last) { chordsCut++; if (last.note && n.midi > last.note.midi) { Object.assign(last.note, { finger: undefined, string: undefined }, n); } continue; }
            const tie = kidsOf(el, "tie").some((x) => x.attrs.type === "stop"), prev = notes[notes.length - 1];
            if (tie && prev && prev.midi === n.midi && Math.abs(prev.start + prev.dur - at) < EPS) { prev.dur += dur; prev.slur = slur; last = { at, note: null }; continue; }
            n.slur = slur; notes.push(n); last = { at, note: n };
          }
        }
        t = end;
        bars.push({ n: me.attrs.number && /\d/.test(me.attrs.number) ? me.attrs.number : String(mi + 1), start, len: end - start, beats, unit, fifths, minor });
      }
      return { name: names.get(part.attrs.id) || `Part ${pi + 1}`, notes, bars, chordsCut, grace };
    });
    const composer = kidsOf(kid(score, "identification"), "creator").find((c) => c.attrs.type === "composer");
    return { kind: "MusicXML", title: str(deep(score, "work", "work-title")) || str(kid(score, "movement-title")), composer: str(composer), tempo, parts };
  }

  // ---------- .mxl: a zip with META-INF/container.xml naming the score ----------
  const MAX_XML = 30 * 1024 * 1024;
  async function inflate(bytes) {
    const r = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), out = [];
    let size = 0;
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      size += value.length;
      if (size > MAX_XML) { r.cancel(); throw new ScoreError("The score inside this file is too large."); }
      out.push(value);
    }
    return new Uint8Array(await new Blob(out).arrayBuffer());
  }
  async function unzip(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
    let e = bytes.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new ScoreError("This .mxl file is damaged.");
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl)), body = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      files.set(name, async () => { const raw = bytes.subarray(body, body + size); return new TextDecoder().decode(method === 0 ? raw : await inflate(raw)); });
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }
  async function readMXL(bytes) {
    const files = await unzip(bytes), box = files.get("META-INF/container.xml");
    let name = null;
    if (box) name = (kidsOf(deep(parseXML(await box()), "container", "rootfiles"), "rootfile")[0] || { attrs: {} }).attrs["full-path"];
    name = files.has(name) ? name : [...files.keys()].find((k) => /\.(musicxml|xml)$/i.test(k) && !k.startsWith("META-INF"));
    if (!name) throw new ScoreError("There's no score inside this .mxl file.");
    return readMusicXML(await files.get(name)());
  }

  // ---------- MIDI ----------
  // Spell a pitch in a key: the 12 names around it on the circle of fifths, three to the flat side
  function spellIn(midi, fifths) {
    for (let k = fifths - 3; k <= fifths + 8; k++) {
      const i = k + 1, letter = [3, 0, 4, 1, 5, 2, 6][((i % 7) + 7) % 7], acc = Math.floor(i / 7); // F C G D A E B, then sharps; flats before
      if ((((PC[letter] + acc - midi) % 12) + 12) % 12 === 0) return { letter, acc, oct: Math.round((midi - PC[letter] - acc) / 12) - 1 };
    }
    return null;
  }
  function readMIDI(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (p) => String.fromCharCode(...bytes.subarray(p, p + 4));
    const tpq = v.getUint16(12), tracks = v.getUint16(10);
    if (tpq & 0x8000 || !tpq) throw new ScoreError("This MIDI file is timed in seconds, not beats, so its rhythm can't be read.");
    const times = [], keys = [], out = new Map();
    let tempo = null, p = 8 + v.getUint32(4), last = 0;
    for (let k = 0; k < tracks && p + 8 <= bytes.length; k++) {
      const size = v.getUint32(p + 4), end = Math.min(bytes.length, p + 8 + size), isTrack = tag(p) === "MTrk";
      let q = p + 8, t = 0, status = 0, name = "";
      p = end;
      if (!isTrack) continue;
      const vlq = () => { let n = 0, b; do { b = bytes[q++]; n = n * 128 + (b & 127); } while (b & 128 && q < end); return n; };
      const on = new Map(), mine = new Map();
      while (q < end) {
        t += vlq();
        if (bytes[q] & 128) status = bytes[q++];
        if (status === 0xff) {
          const type = bytes[q++], n = vlq(), d = bytes.subarray(q, q + n); q += n;
          if (type === 0x03 && !name) name = new TextDecoder().decode(d).trim();
          if (type === 0x51 && tempo === null) tempo = 60000000 / ((d[0] << 16) | (d[1] << 8) | d[2]);
          if (type === 0x58) times.push({ t: t / tpq, beats: d[0], unit: 2 ** d[1] });
          if (type === 0x59) keys.push({ t: t / tpq, fifths: (d[0] << 24) >> 24, minor: d[1] === 1 });
        } else if (status === 0xf0 || status === 0xf7) q += vlq();
        else {
          const kind = status >> 4, ch = status & 15, a = bytes[q++], b = kind === 12 || kind === 13 ? 0 : bytes[q++], id = ch * 128 + a;
          if (kind === 9 && b > 0) { if (!on.has(id)) on.set(id, t); }
          else if ((kind === 8 || kind === 9) && on.has(id)) {
            if (ch !== 9) { if (!mine.has(ch)) mine.set(ch, []); mine.get(ch).push({ midi: a, start: on.get(id) / tpq, dur: (t - on.get(id)) / tpq }); }
            on.delete(id);
          }
        }
        last = Math.max(last, t / tpq);
      }
      for (const [ch, notes] of mine) out.set(`${k}|${ch}`, { name: name || `Track ${k + 1}`, notes });
    }
    if (!out.size) throw new ScoreError("There are no notes in this MIDI file.");
    const sig = (list, t, d) => list.filter((x) => x.t <= t + EPS).sort((a, b) => a.t - b.t).pop() || d;
    const bars = [];
    for (let t = 0; t < last - EPS && bars.length < 5000; ) { const s = sig(times, t, { beats: 4, unit: 4 }), k = sig(keys, t, { fifths: 0, minor: false }), len = (s.beats * 4) / s.unit; bars.push({ n: String(bars.length + 1), start: t, len, beats: s.beats, unit: s.unit, fifths: k.fifths, minor: k.minor }); t += len; }
    // Played times → written ones: the nearest 16th or triplet 8th, and a note lasts to the next one unless there's a real rest
    const snap = (x) => { const a = Math.round(x * 4) / 4, b = Math.round(x * 3) / 3; return Math.abs(x - b) < Math.abs(x - a) - 0.02 ? b : a; };
    const parts = [...out.values()].map(({ name, notes }) => {
      const at = new Map(); let chordsCut = 0;
      for (const n of notes) { const s = snap(n.start), k = s.toFixed(3), o = at.get(k); if (o) chordsCut++; if (!o || n.midi > o.midi) at.set(k, { ...n, start: s }); }
      const line = [...at.values()].sort((a, b) => a.start - b.start);
      line.forEach((n, i) => {
        const bar = bars.find((b) => n.start < b.start + b.len - EPS), next = i + 1 < line.length ? line[i + 1].start : bar && n.start + n.dur <= bar.start + bar.len + EPS ? bar.start + bar.len : Infinity;
        const room = next - n.start, d = Math.max(0.25, snap(n.dur));
        n.dur = room - n.dur < Math.max(0.3, room * 0.3) ? room : Math.min(room, d);
        Object.assign(n, spellIn(n.midi, sig(keys, n.start, { fifths: 0 }).fifths));
      });
      return { name, notes: line, bars, chordsCut, grace: 0 };
    });
    return { kind: "MIDI", title: "", composer: "", tempo, parts };
  }

  // bytes: Uint8Array → { kind, title, composer, tempo (quarters a minute, or null), parts }
  async function read(bytes) {
    let s;
    try {
      if (bytes[0] === 0x50 && bytes[1] === 0x4b) s = await readMXL(bytes);
      else if (String.fromCharCode(...bytes.subarray(0, 4)) === "MThd") s = readMIDI(bytes);
      else if (String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF") throw new ScoreError("A PDF is a picture of the page, so the app can't read its notes. Attach the PDF to a chat with Claude instead and ask for the piece.");
      else {
        const u16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
        s = readMusicXML(new TextDecoder(u16 ? (bytes[0] === 0xff ? "utf-16le" : "utf-16be") : "utf-8").decode(bytes));
      }
    } catch (e) {
      if (e instanceof ScoreError) throw e;
      throw new ScoreError("This file couldn't be read as MusicXML or MIDI.");
    }
    s.parts = s.parts.filter((p) => p.notes.length >= 2);
    if (!s.parts.length) throw new ScoreError("There's no melody in this file.");
    return s;
  }
  // The part to suggest: one called violin (or vln.), else the first that fits the violin
  function violinPart(score) {
    const named = score.parts.findIndex((p) => /viol(?!a\b|onc)|vln|vl\.|geige/i.test(p.name));
    if (named >= 0) return named;
    return Math.max(0, score.parts.findIndex((p) => p.notes.every((n) => n.midi >= 55 && n.midi <= 100)));
  }

  // ---------- Fingering ----------
  // The cheapest path through the notes: stay in a position, shift near rests and open strings, cross strings one at a time,
  // and keep to the positions allowed. A fingering printed in the score wins. → [{ string, finger, pos }] or null for a note off the violin.
  function finger(notes, { positions = [1, 3] } = {}) {
    const allowed = new Set(positions), HIGHEST = 8;
    const options = (n) => {
      const all = [];
      STRINGS.forEach((s, si) => {
        if (n.midi < OPEN[s] || n.midi > OPEN[s] + 26) return;
        if (n.midi === OPEN[s]) { for (const hand of allowed) all.push({ string: s, si, finger: "0", pos: null, hand, cost: 0.4 }); return; }
        const steps = Math.max(1, n.oct * 7 + n.letter - OPEN_DIATONIC[s]);
        for (let f = 1; f <= 4; f++) { const hand = steps - f + 1; if (hand >= 1 && hand <= HIGHEST) all.push({ string: s, si, finger: String(f), pos: hand, hand, cost: (allowed.has(hand) ? 0 : 40) + (hand > 1 ? 0.3 : 0) + (f === 4 ? 0.8 : 0) }); }
        if (steps - 4 >= 1 && steps - 4 <= HIGHEST) all.push({ string: s, si, finger: "4x", pos: steps - 4, hand: steps - 4, cost: 6 + (allowed.has(steps - 4) ? 0 : 40) });
      });
      return all.map((o) => ({ ...o, cost: o.cost + (n.finger !== undefined && n.finger !== o.finger ? 100 : 0) + (n.string && n.string !== o.string ? 100 : 0) }));
    };
    let prev = null; const trail = [];
    for (let i = 0; i < notes.length; i++) {
      const os = options(notes[i]);
      if (!os.length) return null;
      const rest = i > 0 && notes[i].start - (notes[i - 1].start + notes[i - 1].dur) > 0.2;
      const cur = os.map((o) => {
        if (!prev) return { ...o, total: o.cost, from: -1 };
        let best = null;
        prev.forEach((q, k) => {
          const far = Math.abs(o.hand - q.hand), cross = Math.abs(o.si - q.si);
          const shift = far ? (rest || q.finger === "0" ? 2.5 : 6) + far * 0.5 + (o.finger === "4" ? 1 : 0) : 0;
          const hop = !far && cross && o.finger === q.finger && o.finger !== "0" ? 0.8 : 0; // the same finger straight across
          const total = q.total + o.cost + shift + cross * 0.7 + (cross > 1 ? 2 : 0) + hop;
          if (!best || total < best.total) best = { total, from: k };
        });
        return { ...o, ...best };
      });
      trail.push(cur); prev = cur;
    }
    if (!trail.length) return [];
    let k = prev.reduce((b, x, i) => (x.total < prev[b].total ? i : b), 0);
    const out = [];
    for (let i = trail.length - 1; i >= 0; i--) { const o = trail[i][k]; out.unshift({ string: o.string, finger: o.finger, pos: o.pos }); k = o.from; }
    return out;
  }

  // ---------- Score → piece ----------
  const ACC = { "-2": "bb", "-1": "b", 0: "", 1: "#", 2: "##" };
  const MAJOR = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"], MINOR = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];
  const keyOf = (b) => ((b.minor ? MINOR : MAJOR)[b.fifths + 7] || "C") + (b.minor ? " minor" : " major");
  const okBeats = (b) => b >= 0.25 - EPS && b <= 8 + EPS && Math.abs(b * 12 - Math.round(b * 12)) < 0.02;
  const tidy = (b) => Math.round(Math.round(b * 12) / 12 * 1000) / 1000;

  // One passage's bars → the drill's notes with lengths in beats, or { error }. unit: beats per quarter note.
  function lay(notes, from, unit) {
    const items = []; let at = from, bad = false;
    const rest = (len) => { for (; len > EPS; len -= 8) { const r = Math.min(8, len); if (!okBeats(r)) bad = true; items.push({ rest: tidy(r) }); } };
    notes.forEach((n, i) => {
      rest((n.start - at) * unit);
      const next = notes[i + 1], len = Math.min(n.dur, next ? next.start - n.start : Infinity) * unit, b = Math.min(8, len);
      if (!okBeats(b)) bad = true;
      items.push({ n, beats: tidy(b) });
      at = n.start + b / unit;
    });
    return bad ? null : items;
  }
  const MAX_NOTES = 64;

  // opts: { part, title, composer, short (starts the drills' titles), barsPer (4), positions, from, to (bar numbers in order, 1 = first) }
  // → { piece (works.js format), skipped: [{ bars, why }] }
  function toPiece(score, opts = {}) {
    const part = score.parts[opts.part ?? violinPart(score)], barsPer = opts.barsPer || 4;
    const bars = part.bars.slice((opts.from || 1) - 1, opts.to || undefined), skipped = [], passages = [];
    const title = (opts.title || score.title || "My piece").trim().slice(0, 80), short = (opts.short || title).trim().slice(0, 20).trim();
    const label = (g) => (g.length > 1 ? `${g[0].n}–${g[g.length - 1].n}` : g[0].n);
    const inBars = (g) => { const a = g[0].start, z = g[g.length - 1].start + g[g.length - 1].len; return part.notes.filter((n) => n.start >= a - EPS && n.start < z - EPS); };
    const add = (all) => {
      const g = all.slice(); // without the bars at either end where this part is silent
      while (g.length && !inBars([g[0]]).length) g.shift();
      while (g.length && !inBars([g[g.length - 1]]).length) g.pop();
      if (!g.length) return;
      const notes = inBars(g), b = g[0], name = label(g), short1 = Math.max(0, (b.beats * 4) / b.unit - b.len), up = g.length > 1 && short1 > EPS; // a short first bar is a pickup
      if (notes.length < 2) { if (notes.length) skipped.push({ bars: name, why: "only one note" }); return; }
      // A beat is a quarter, or an 8th in 6/8 and the like; shorter values than a 16th of that make the beat shorter still
      const compound = b.unit === 8 || b.unit === 16, base = b.unit === 16 ? 4 : compound ? 2 : 1;
      let unit = base, items = null;
      for (const u of [base, base * 2, base * 4]) { items = lay(notes, up ? notes[0].start : b.start, u); if (items) { unit = u; break; } }
      if (!items) { skipped.push({ bars: name, why: "a rhythm the app can't time (longer than 8 beats or an unusual tuplet)" }); return; }
      if (items.length > MAX_NOTES) {
        if (g.length > 1) { const h = Math.ceil(g.length / 2); add(g.slice(0, h)); add(g.slice(h)); } else skipped.push({ bars: name, why: `more than ${MAX_NOTES} notes in one bar` });
        return;
      }
      const fs = finger(notes, { positions: opts.positions });
      if (!fs) { skipped.push({ bars: name, why: "a note outside the violin's range" }); return; }
      let perBar = ((b.beats * 4) / b.unit) * unit;
      while (perBar > 6) perBar = perBar % 2 === 0 ? perBar / 2 : perBar % 3 === 0 ? perBar / 3 : 0;
      const before = up ? tidy(((b.start + b.len - notes[0].start) * unit) % (Number.isInteger(perBar) && perBar >= 2 ? perBar : 4)) : 0;
      let k = 0;
      // Slower than written to begin with; the tempo ladder brings it up
      const bpm = Math.max(40, Math.min(120, Math.round((score.tempo || 90) * unit * 0.6)));
      const drill = { format: "fingerboard-coach/drill@1", title: `${short} ${passages.length + 1} · bars ${name}`, key: keyOf(b), bpm, ...(Number.isInteger(perBar) && perBar >= 2 ? { beatsPerBar: perBar } : {}), ...(b.unit === 8 && unit === 2 && perBar >= 2 ? { beatUnit: 8 } : {}), ...(before > EPS ? { pickup: before } : {}),
        notes: items.map((x, i) => {
          if (x.rest) return { rest: x.rest };
          const f = fs[k++];
          return { note: LETTERS[x.n.letter] + (ACC[x.n.acc] ?? "") + x.n.oct, string: f.string, finger: f.finger === "4x" ? "4x" : +f.finger, ...(f.pos ? { position: f.pos } : {}), beats: x.beats, ...(x.n.slur && items[i + 1] && !items[i + 1].rest ? { slur: true } : {}) };
        }) };
      passages.push({ title: `Bars ${name}`, bars: name, drills: [drill] });
    };
    // A change of metre or key starts a new passage; a short first bar (a pickup) goes with the bars after it
    let g = [];
    const full = () => g.filter((b, i) => !(i === 0 && b.len < (b.beats * 4) / b.unit - EPS)).length;
    for (const b of bars) {
      const a = g[0];
      if (a && (full() >= barsPer || a.beats !== b.beats || a.unit !== b.unit || a.fifths !== b.fifths)) { add(g); g = []; }
      g.push(b);
    }
    if (g.length) add(g);
    return { piece: { format: "fingerboard-coach/piece@1", title, ...(opts.composer || score.composer ? { composer: (opts.composer || score.composer).slice(0, 80) } : {}), ...(bars.length ? { key: keyOf(bars[0]) } : {}), passages }, skipped };
  }

  const api = { ScoreError, read, readMusicXML, readMIDI, violinPart, finger, spellIn, toPiece };
  if (node) module.exports = api;
  else root.Score = api;
})(this);
