// A rhythm run next to the page: what goes under each note of the results' staff, and the run's own recording cut
// so its first downbeat is at a known place. The notes come from Rhythm.score.
// Pure logic. Works in the browser (window.Compare) and in Node (module.exports) for testing.
(function (root) {
  "use strict";

  // A cell's colour follows the app's: inside the window, inside twice the window, outside it
  const level = (v, tol) => (Math.abs(v) <= tol ? "ok" : Math.abs(v) <= tol * 2 ? "near" : "bad");
  const signed = (v, up, down) => { const n = Math.round(Math.abs(v)); return n ? (v > 0 ? up : down) + n : "0"; };

  /**
   * One column per written note. notes: Rhythm.score().notes; o: { tol (¢), tolMs, holdFrac, name(midi) }
   * → [{ label, pitch, time, held, say }]; pitch, time and held are { text, cls } (held only when it was cut short).
   * Arrows point the way it went on the staff: ↑ sharp, ↓ flat, ← early, → late.
   */
  function cells(notes, o) {
    return notes.map((x) => {
      const label = x.item.label + (x.item.oct === undefined ? "" : x.item.oct), out = { label: x.item.label, held: null };
      if (x.missed) return { ...out, pitch: { text: "×", cls: "bad" }, time: { text: "", cls: "none" }, say: `${label}: not heard.` };
      out.pitch = x.wrong !== null ? { text: o.name(x.wrong), cls: "bad" } : x.cents === null ? { text: "?", cls: "none" } : { text: signed(x.cents, "↑", "↓"), cls: level(x.cents, o.tol) };
      out.time = { text: signed(x.timing, "→", "←"), cls: level(x.timing, o.tolMs) };
      if (!x.held) out.held = { text: `${Math.round((100 * x.heldBeats) / x.beats)}%`, cls: "bad" };
      const c = Math.round(Math.abs(x.cents || 0)), ms = Math.round(Math.abs(x.timing));
      const pitch = x.wrong !== null ? `you played ${o.name(x.wrong)}` : x.cents === null ? "too short to measure its pitch" : c ? `${c}¢ ${x.cents > 0 ? "sharp" : "flat"}` : "dead in tune";
      return { ...out, say: `${label}: ${pitch}, ${ms ? `${ms} ms ${x.timing > 0 ? "late" : "early"}` : "exactly on time"}${out.held ? `, held ${out.held.text} of its length` : ""}.` };
    });
  }

  // The part of a recording between two times. chunks: [{ t (s, of its first sample), x (samples) }] in order → samples;
  // anything not recorded is silence, so a time is always the same number of samples in.
  function cut(chunks, rate, from, to) {
    const out = new Float32Array(Math.max(1, Math.round((to - from) * rate)));
    for (const { t, x } of chunks) {
      const at = Math.round((t - from) * rate), skip = Math.max(0, -at);
      if (at < out.length && skip < x.length) out.set(x.subarray(skip, Math.min(x.length, out.length - at)), at + skip);
    }
    return out;
  }

  // How much to turn a recording up so its loud parts play at `target`, whatever the microphone's level.
  // The loud parts are the 98th percentile, so one knock on the violin doesn't set it. A near-silent one isn't blown up.
  function gain(x, target = 0.35, max = 40) {
    const a = [];
    for (let i = 0; i < x.length; i += 16) a.push(Math.abs(x[i]));
    a.sort((p, q) => p - q);
    return Math.min(max, target / Math.max(1e-6, a[Math.floor(a.length * 0.98)] || 0));
  }

  const api = { cells, cut, gain };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Compare = api;
})(typeof window !== "undefined" ? window : globalThis);
