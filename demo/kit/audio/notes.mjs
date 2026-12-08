// A short way to write scripted playing on a command line (the verification tool's `audio play --notes`):
//
//   E4:1.6 F#4+2:2 r:0.6        E4 for 1.6 s, F♯4 two cents sharp for 2 s, then 0.6 s of silence
//   3x(E4 F#4-30:0.8 r)         the group three times
//
// A note is a letter, an optional # or b (♯ and ♭ work too), an octave (A4 = 440 Hz), optionally +cents or -cents,
// optionally :seconds (0.75 if left out). m66 is the note with MIDI number 66. r or rest is silence (0.6 s if no
// length is given). Anything this cannot say (a finger that slides) is a passage in JSON, the format of glides.mjs.
import { writeWav, SAMPLE_RATE } from "./synth.mjs";
import { renderGlides } from "./glides.mjs";

const SEMIS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const noteName = (midi) => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
export const NOTE_SEC = 0.75, REST_SEC = 0.6;

/** "E4:1.6 F#4+2:2 r:0.6" → [{ midi, cents, sec }, { rest }] (the passage format of glides.mjs). */
export function parseNotes(text) {
  const tokens = String(text).replace(/[()]/g, (c) => ` ${c} `).replace(/(\d+)\s*x\s+\(/gi, "$1x (").split(/[\s,]+/).filter(Boolean);
  let i = 0;
  const seq = (inGroup) => {
    const out = [];
    while (i < tokens.length) {
      const tok = tokens[i++];
      if (tok === ")") { if (!inGroup) throw new Error(`")" without "(" in "${text}"`); return out; }
      const rep = /^(\d+)x$/i.exec(tok);
      if (rep) {
        if (tokens[i++] !== "(") throw new Error(`"${tok}" must be followed by a group in brackets, like 3x(E4 F#4 r)`);
        const inner = seq(true);
        for (let k = 0; k < +rep[1]; k++) out.push(...inner.map((n) => ({ ...n })));
        continue;
      }
      if (tok === "(") throw new Error(`a group needs a count before it, like 3x(E4 F#4 r)`);
      const rest = /^(?:r|rest)(?::(\d*\.?\d+))?$/i.exec(tok);
      if (rest) { out.push({ rest: rest[1] ? +rest[1] : REST_SEC }); continue; }
      const m = /^(?:([A-Ga-g])([#♯b♭]?)(-?\d)|m(\d{1,3}))([+\-−]\d*\.?\d+)?(?::(\d*\.?\d+))?$/.exec(tok);
      if (!m) throw new Error(`"${tok}" is not a note. Write notes like E4, F#4+30:0.8 or Bb3-12, a rest like r:0.6, a group like 3x(E4 F#4 r)`);
      const midi = m[4] !== undefined ? +m[4] : SEMIS[m[1].toLowerCase()] + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? -1 : 0) + (+m[3] + 1) * 12;
      const sec = m[6] !== undefined ? +m[6] : NOTE_SEC;
      if (!(sec > 0)) throw new Error(`"${tok}" needs a length above 0`);
      if (midi < 36 || midi > 108) throw new Error(`"${tok}" is outside what a scripted violin plays (C2 to C8)`);
      out.push({ midi, cents: m[5] ? +m[5].replace("−", "-") : 0, sec });
    }
    if (inGroup) throw new Error(`a "(" is never closed in "${text}"`);
    return out;
  };
  const passage = seq(false);
  if (!passage.some((n) => !n.rest)) throw new Error("there is no note in it");
  return passage;
}

/**
 * Write the passage as a WAV. Returns { file, seconds, timeline: [{ t, seconds, label, midi, cents } | { t, seconds, rest: true }] }
 * with t in seconds from the start of the file.
 */
export function writePassage(file, passage, { leadIn = 0.3, tail = 0.3, gap = 0.08 } = {}) {
  if (!Array.isArray(passage)) throw new Error("a passage is a list: [{ midi, cents, sec }, { rest }] (see demo/kit/audio/glides.mjs)");
  for (const n of passage) {
    if (n == null || typeof n !== "object") throw new Error(`a passage entry must be an object, got ${JSON.stringify(n)}`);
    if (n.rest === undefined && !(Number.isFinite(n.midi) && n.sec > 0)) throw new Error(`a passage entry needs midi and sec, or rest: ${JSON.stringify(n)}`);
  }
  const samples = renderGlides(passage, { leadIn, tail, gap });
  writeWav(file, samples);
  let t = leadIn;
  const timeline = passage.map((n) => {
    const row = n.rest !== undefined ? { t: +t.toFixed(3), seconds: n.rest, rest: true }
      : { t: +t.toFixed(3), seconds: n.sec, label: noteName(n.midi) + (n.path ? " (moving)" : n.cents ? ` ${n.cents > 0 ? "+" : "−"}${Math.abs(n.cents)}¢` : ""), midi: n.midi, cents: n.path ? n.path[0][1] : n.cents || 0 };
    t += (n.rest ?? n.sec) + (n.rest !== undefined ? 0 : gap);
    return row;
  });
  return { file, seconds: samples.length / SAMPLE_RATE, timeline };
}
