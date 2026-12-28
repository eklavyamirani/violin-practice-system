// Run: node test/score.test.js — checks reading MusicXML, .mxl and MIDI files into a piece: notes, ties, chords, voices, metres,
// pickups, spelling, fingerings, and that every passage made is a drill the app accepts. All music here is made up.
const S = require("../score.js"), W = require("../works.js"), D = require("../drills.js");
const zlib = require("zlib");
let fails = 0;
const check = (name, ok, detail) => { if (!ok) { fails++; console.log(`FAIL ${name}`, detail !== undefined ? JSON.stringify(detail) : ""); } };
const enc = (s) => new TextEncoder().encode(s);

// "D5 1" → a note of that many quarters (divisions 12); extras go inside <note>
const note = (t, q, extra = "", tech = "") => { const m = /^([A-G])(#|b)?(\d)$/.exec(t); return `<note>${extra}<pitch><step>${m[1]}</step>${m[2] ? `<alter>${m[2] === "#" ? 1 : -1}</alter>` : ""}<octave>${m[3]}</octave></pitch><duration>${q * 12}</duration><voice>1</voice>${tech ? `<notations><technical>${tech}</technical></notations>` : ""}</note>`; };
const rest = (q) => `<note><rest/><duration>${q * 12}</duration><voice>1</voice></note>`;
const attrs = (fifths, b, u) => `<attributes><divisions>12</divisions><key><fifths>${fifths}</fifths></key><time><beats>${b}</beats><beat-type>${u}</beat-type></time></attributes>`;
const xml = (bars, { name = "Violin", first = 1, more = "", list = "" } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>Test &amp; Tune</work-title></work><identification><creator type="composer">A. Nonymous</creator></identification>
<part-list>${list}<score-part id="P1"><part-name>${name}</part-name></score-part></part-list>${more}<part id="P1">${bars.map((b, i) => `<measure number="${i + first}">${b}</measure>`).join("")}</part></score-partwise>`;
const drillsOf = (p) => p.passages.flatMap((x) => x.drills);
const accepted = (r, name) => { const v = W.parseImport(JSON.stringify(r.piece)); check(`${name}: the app accepts every drill`, v.errors.length === 0 && v.warnings.length === 0, [v.errors, v.warnings]); };

(async () => {
  // ---------- MusicXML ----------
  {
    const four = [note("D5", 1), note("E5", 1), note("F#5", 1), note("G5", 1)].join("");
    const s = await S.read(enc(xml([`${attrs(2, 4, 4)}<direction><sound tempo="100"/></direction>${four}`, note("A5", 2) + note("B5", 2, `<tie type="start"/>`), note("B5", 1, `<tie type="stop"/>`) + rest(1) + note("A5", 2), four, four])));
    const p = s.parts[0];
    check("title, composer, tempo", s.title === "Test & Tune" && s.composer === "A. Nonymous" && s.tempo === 100, s);
    check("tied notes are one note", p.notes.filter((n) => n.midi === 83).length === 1 && p.notes.find((n) => n.midi === 83).dur === 3, p.notes);
    const r = S.toPiece(s, { short: "Tune" }), d = drillsOf(r.piece);
    check("four bars a passage, then the rest", r.piece.passages.map((x) => x.bars).join() === "1–4,5", r.piece.passages.map((x) => x.bars));
    check("the rest is kept, the key and a slower tempo are set", d[0].notes.some((n) => n.rest === 1) && d[0].key === "D major" && d[0].bpm === 60 && d[0].beatsPerBar === 4, d[0]);
    check("first position in D major", d[0].notes.slice(0, 4).map((n) => `${n.string}${n.finger}`).join() === "A3,E0,E1,E2", d[0].notes.slice(0, 4));
    accepted(r, "MusicXML");
    check("only bars 2 to 3", S.toPiece(s, { from: 2, to: 3 }).piece.passages.map((x) => x.bars).join() === "2–3");
  }
  {
    // Chords keep the top note, a second voice and grace notes are left out, a printed fingering wins
    const s = S.readMusicXML(xml([`${attrs(0, 4, 4)}${note("C5", 1)}${note("E5", 1, "<chord/>")}<note><grace/><pitch><step>B</step><octave>4</octave></pitch><voice>1</voice></note>${note("D5", 1, "", "<fingering>1</fingering><string>2</string>")}${note("E5", 2)}<backup><duration>48</duration></backup>${note("C4", 4).replace("<voice>1", "<voice>2")}`]));
    check("top of the chord, one voice, no grace notes", s.parts[0].notes.map((n) => n.midi).join() === "76,74,76" && s.parts[0].chordsCut === 1 && s.parts[0].grace === 1, s.parts[0]);
    const n = drillsOf(S.toPiece(s).piece)[0].notes[1];
    check("the score's own fingering", n.string === "A" && n.finger === 1 && n.position === 3, n);
  }
  {
    // 6/8 counts 8ths; a pickup lines up with the downbeat; 32nds make the beat shorter; silent bars at the ends go
    const sic = `${note("D5", 0.75)}${note("E5", 0.25)}${note("F#5", 0.5)}${note("G5", 1)}${note("F#5", 0.5)}`;
    const r = S.toPiece(S.readMusicXML(xml([attrs(2, 6, 8) + sic, sic]))), d = drillsOf(r.piece)[0];
    check("6/8: a beat is an 8th", d.beatsPerBar === 6 && d.beatUnit === 8 && d.notes.slice(0, 3).map((n) => n.beats).join() === "1.5,0.5,1", d);
    accepted(r, "6/8");
    // Slurs: over a tie, over the bar line, one ending where the next starts, and one cut off by a rest
    const sl = (...t) => `<notations>${t.map((x) => `<slur type="${x}" number="1"/>`).join("")}</notations>`;
    const bowed = drillsOf(S.toPiece(S.readMusicXML(xml([attrs(2, 4, 4) + note("D5", 1).replace("</note>", `${sl("start")}</note>`) + note("E5", 1) + note("F#5", 1).replace("</note>", `${sl("stop", "start")}</note>`) + note("G5", 1, `<tie type="start"/>`),
      note("G5", 1, `<tie type="stop"/>`) + note("A5", 1).replace("</note>", `${sl("stop")}</note>`) + note("B5", 0.5).replace("</note>", `${sl("start")}</note>`) + rest(0.5) + note("A5", 1)]))).piece)[0];
    check("slurs", bowed.notes.map((x) => (x.rest ? "r" : x.slur ? 1 : 0)).join("") === "111100r0", bowed.notes);
    const up = drillsOf(S.toPiece(S.readMusicXML(xml([`${attrs(1, 3, 4)}${note("D5", 1)}`, note("G5", 2) + note("A5", 1)], { first: 0 }))).piece)[0];
    check("pickup: before the first bar line, no rests up to it", up.pickup === 1 && up.notes.length === 3 && up.beatsPerBar === 3, up);
    const late = S.toPiece(S.readMusicXML(xml([`${attrs(1, 3, 4)}${rest(0.5)}${note("D5", 0.5)}`, note("G5", 2) + note("A5", 1)], { first: 0 })));
    check("pickup: a rest at its start is left out", drillsOf(late.piece)[0].pickup === 0.5 && !drillsOf(late.piece)[0].notes[0].rest, drillsOf(late.piece)[0]);
    accepted(late, "pickup");
    const fast = S.toPiece(S.readMusicXML(xml([`${attrs(0, 2, 4)}${note("A4", 0.125)}${note("B4", 0.125)}${note("C5", 0.75)}${note("D5", 1)}`])));
    check("32nds: 0.25 of a shorter beat", drillsOf(fast.piece)[0].notes[0].beats === 0.25 && drillsOf(fast.piece)[0].beatsPerBar === 4, drillsOf(fast.piece)[0]);
    accepted(fast, "32nds");
    const quiet = S.toPiece(S.readMusicXML(xml([attrs(0, 4, 4) + rest(4), rest(4), note("A4", 2) + note("B4", 2), rest(4)])));
    check("silent bars trimmed", quiet.piece.passages[0].bars === "3" && !drillsOf(quiet.piece)[0].notes.some((n) => n.rest), quiet.piece.passages);
    const trip = S.toPiece(S.readMusicXML(xml([attrs(0, 2, 4) + [note("A4", 1 / 3), note("B4", 1 / 3), note("C5", 1 / 3), note("D5", 1)].join("")])));
    check("triplets", drillsOf(trip.piece)[0].notes[0].beats === 0.333, drillsOf(trip.piece)[0].notes);
    accepted(trip, "triplets");
    const dense = S.toPiece(S.readMusicXML(xml(Array.from({ length: 4 }, (_, i) => (i ? "" : attrs(0, 6, 4)) + Array.from({ length: 24 }, (_, k) => note(k % 2 ? "B4" : "C5", 0.25)).join("")))));
    check("over 64 notes: split", dense.piece.passages.map((x) => x.bars).join() === "1–2,3–4", dense.piece.passages.map((x) => x.bars));
    accepted(dense, "dense");
    const low = S.toPiece(S.readMusicXML(xml([attrs(0, 4, 4) + note("C3", 2) + note("D3", 2), note("A4", 2) + note("B4", 2)])), { barsPer: 1 });
    check("out of range: said, not guessed", low.skipped.length === 1 && low.skipped[0].bars === "1" && low.piece.passages.length === 1, low);
    accepted(low, "after a skipped bar");
  }
  {
    // The violin among other parts
    const s = S.readMusicXML(xml([attrs(0, 4, 4) + note("A4", 2) + note("B4", 2)], { list: `<score-part id="P0"><part-name>Viola</part-name></score-part>`, more: `<part id="P0"><measure number="1">${attrs(0, 4, 4)}${note("C4", 2)}${note("D4", 2)}</measure></part>` }));
    check("suggests the violin, not the viola", S.violinPart(s) === 1, s.parts.map((p) => p.name));
  }
  for (const [name, bytes, re] of [["PDF", enc("%PDF-1.7"), /Attach the PDF/], ["not a score", enc("<html></html>"), /isn't a MusicXML/], ["cut short", enc("<score-partwise><part>"), /cut short/], ["junk", new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0]), /couldn't be read/]]) {
    let m = ""; try { await S.read(bytes); } catch (e) { m = e.message; }
    check(`${name}: says why`, re.test(m), m);
  }

  // ---------- .mxl (a zip, deflated) ----------
  {
    const files = [["META-INF/container.xml", `<container><rootfiles><rootfile full-path="s.xml"/></rootfiles></container>`], ["s.xml", xml([attrs(0, 4, 4) + note("A4", 2) + note("B4", 2)])]];
    const parts = [], dir = []; let at = 0;
    for (const [name, text] of files) {
      const raw = zlib.deflateRawSync(Buffer.from(text)), h = Buffer.alloc(30), c = Buffer.alloc(46);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(name.length, 26);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(raw.length, 20); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
      parts.push(h, Buffer.from(name), raw); dir.push(c, Buffer.from(name)); at += 30 + name.length + raw.length;
    }
    const d = Buffer.concat(dir), e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(2, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
    const s = await S.read(new Uint8Array(Buffer.concat([...parts, d, e])));
    check(".mxl opens", s.parts[0].notes.length === 2 && s.kind === "MusicXML", s);
  }

  // ---------- MIDI ----------
  {
    const TPQ = 480, vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
    const track = (name, ch, notes, meta = []) => { const ev = [[0, [0xff, 3, name.length, ...Buffer.from(name)]], ...meta.map((m) => [0, m])]; for (const [m, on, len] of notes) ev.push([on * TPQ, [0x90 | ch, m, 80]], [(on + len) * TPQ, [0x80 | ch, m, 0]]); ev.sort((a, b) => a[0] - b[0]); let t = 0; const b = []; for (const [at, d] of ev) { b.push(...vlq(Math.round(at) - t), ...d); t = Math.round(at); } b.push(0, 0xff, 0x2f, 0); const h = Buffer.alloc(8); h.write("MTrk"); h.writeUInt32BE(b.length, 4); return Buffer.concat([h, Buffer.from(b)]); };
    const head = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 3, TPQ >> 8, TPQ & 255]);
    // Played a little loosely, detached by 10%: D major, 3/4, ♩=120
    const tune = [[74, 0], [76, 1], [78, 1.5], [79, 2], [73, 3], [74, 4]].map(([m, on], i, a) => [m, on + (i % 2 ? 0.02 : 0), ((a[i + 1] || [0, 6])[1] - on) * 0.9]);
    const s = await S.read(new Uint8Array(Buffer.concat([head, track("", 0, [], [[0xff, 0x51, 3, 0x07, 0xa1, 0x20], [0xff, 0x58, 4, 3, 2, 24, 8], [0xff, 0x59, 2, 2, 0]]), track("Piano", 1, [[50, 0, 3], [38, 3, 3]]), track("Violin", 0, tune)])));
    const v = s.parts[S.violinPart(s)];
    check("tempo, metre, bars", s.tempo === 120 && v.bars.length === 2 && v.bars[0].beats === 3, [s.tempo, v.bars]);
    check("loose playing → written lengths", v.notes.map((n) => n.dur).join() === "1,0.5,0.5,1,1,2", v.notes);
    const r = S.toPiece(s, { title: "Waltz" }), d = drillsOf(r.piece)[0];
    check("spelled in the key", d.notes.map((n) => n.note).join() === "D5,E5,F#5,G5,C#5,D5" && d.key === "D major" && d.beatsPerBar === 3, d);
    accepted(r, "MIDI");
  }

  // ---------- Fingering ----------
  {
    const P = (t) => { const n = D.parseNote(t); return { midi: n.midi, letter: n.letter, acc: n.acc, oct: n.oct }; }, line = (s) => s.split(" ").map((t, i) => ({ ...P(t), start: i, dur: 1 }));
    const f = (s, o) => S.finger(line(s), o).map((x) => `${x.string}${x.finger}${x.pos > 1 ? "@" + x.pos : ""}`).join(" ");
    check("G major scale in 1st position", f("G3 A3 B3 C4 D4 E4 F#4 G4 A4 B4 C5 D5 E5 F#5 G5") === "G0 G1 G2 G3 D0 D1 D2 D3 A0 A1 A2 A3 E0 E1 E2", f("G3 A3 B3 C4 D4 E4 F#4 G4 A4 B4 C5 D5 E5 F#5 G5"));
    const up = S.finger(line("A5 B5 C#6 D6 C#6 B5 A5"));
    check("above 1st position: one shift up to 3rd and stay", up.every((x) => x.string === "E") && up.filter((x, i) => i && x.pos !== up[i - 1].pos).length <= 2 && Math.max(...up.map((x) => x.pos)) === 3, up);
    check("1st position only: B5 is the 4th finger", f("F#5 G5 A5 B5 A5", { positions: [1] }) === "E1 E2 E3 E4 E3", f("F#5 G5 A5 B5 A5", { positions: [1] }));
    check("a note off the violin: none", S.finger(line("F3 G3")) === null);
    check("spelling by key", ["-2:66", "0:68", "-1:70", "2:61"].map((x) => { const [k, m] = x.split(":"), n = S.spellIn(+m, +k); return "CDEFGAB"[n.letter] + n.acc; }).join() === "F1,G1,B-1,C1");
  }
  console.log(fails ? `score: ${fails} failed` : "score: all passed");
  process.exit(fails ? 1 : 0);
})();
