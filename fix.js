// Watch line and Fix mode. Before a run, the Watch line names the note in the selected drill that has been
// landing off on the same side lately. From it, "Fix this note" and "Fix this progression" run Molly Gebrian's
// microbreaks on that spot (Learn Faster, Perform Better, OUP 2024, Appendix A, ch. 4): three clean repetitions,
// a 10-second break, three more; a repetition with an error starts the set over. Three is her number and the
// default; the player can set how many clean repetitions in a row fill a set (SET_MIN to SET_MAX).
// A repetition is clean like a Place mode try (landing.js): touched down within tolerance and not slid or
// adjusted 15¢ or more after; after a shift, where it settles (a shift's own slide is expected).
// Fix repetitions are logged in their own list (DB.fixes), never in the note history, so the Watch line keeps
// judging the note from real drills.
// Pure logic. Works in the browser (window.Fix) and in Node (module.exports) for testing.
(function (root) {
  "use strict";

  // ---------- The Watch line ----------
  // A note's last landings (DB.notes[key].recent, up to 20) average this far off, with at least this share on that side
  const WATCH_CENTS = 6, WATCH_SIDE = 0.7, WATCH_MIN = 8;
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

  /**
   * The note in a drill to watch: { it, avg, n, side } or null. seq: the drill's notes; notes: DB.notes.
   * Only stopped notes (open strings have nothing to place). The worst one when several qualify.
   */
  function watchOut(seq, notes) {
    let best = null;
    const items = new Map((seq || []).filter((x) => x.pos && x.finger !== "0").map((x) => [x.key, x]));
    for (const it of items.values()) {
      const r = ((notes || {})[it.key] || {}).recent || [];
      if (r.length < WATCH_MIN) continue;
      const avg = mean(r);
      if (Math.abs(avg) < WATCH_CENTS) continue;
      const side = r.filter((c) => Math.sign(c) === Math.sign(avg)).length / r.length;
      if (side >= WATCH_SIDE && (!best || Math.abs(avg) > Math.abs(best.avg))) best = { it, avg, n: r.length, side };
    }
    return best;
  }

  /** The note before the watched one in the drill, for Fix this progression: one across a shift or a string crossing first. */
  function approach(seq, it) {
    let best = null;
    for (let k = 1; k < (seq || []).length; k++) {
      const c = seq[k - 1];
      if (seq[k].key !== it.key || c.key === it.key) continue;
      const score = (c.pos && it.pos && c.pos !== it.pos ? 2 : 0) + (c.string !== it.string ? 1 : 0);
      if (!best || score > best.score) best = { c, score };
    }
    return best ? best.c : null;
  }

  // ---------- Fix mode ----------
  const SET = 3, SET_MIN = 1, SET_MAX = 10, SETS = 2, BREAK_MS = 10000, QUIET_MS = 300, MISS_BREAK = 3;
  const CAPTURE = 60; // a pitch within this many cents of a note is that note (the app's drills use the same)

  /** How many clean repetitions in a row fill a set: a whole number from SET_MIN to SET_MAX; anything else is SET (3). */
  function setSize(n) {
    const v = Math.round(Number(n));
    return n === null || n === undefined || n === "" || !Number.isFinite(v) ? SET : Math.max(SET_MIN, Math.min(SET_MAX, v));
  }

  /**
   * A new fix. kind: "note" | "progression"; target: the watched note; from: the approach note (progression);
   * tol: the cents a clean landing must be within (the drill's medal tolerance); avg: the Watch line's average;
   * t: when it starts (ms), the earliest a repetition's touchdown is looked for; set: clean repetitions in a row
   * that fill a set (the player's setting; 3 when not given).
   */
  function start({ kind, target, from = null, tol, avg = 0, t = null, set = SET }) {
    const steps = kind === "progression" && from ? [from, target] : [target];
    return { kind: steps.length > 1 ? "progression" : "note", steps, target, tol, avg, set: setSize(set),
      phase: "play", step: 0, sets: 0, count: 0, missRun: 0, reps: [], wrong: null, quietSince: null,
      breakUntil: 0, breakWhy: null, last: null, playFrom: t, judging: false };
  }

  // One repetition is over: clean or a miss. cents: where the target landed (null: stopped after a wrong note);
  // slide: how far it was then slid or adjusted (¢, 15 or more) or null. A slid landing is a miss, like in Place mode.
  // quiet: the player has already been quiet for QUIET_MS (stopped after a wrong note), so listen again at once.
  function rep(f, t, cents, quiet = false, slide = null) {
    const ok = cents !== null && f.wrong === null && slide === null && Math.abs(cents) <= f.tol + 1e-6;
    f.reps.push({ c: cents === null ? null : Math.round(cents), ok, ...(f.wrong !== null ? { wrong: f.wrong } : {}), ...(slide !== null ? { s: Math.round(slide) } : {}) });
    f.last = { ok, cents, wrong: f.wrong, slide };
    f.phase = quiet ? "play" : "quiet"; f.quietSince = null; f.step = 0; f.wrong = null; f.judging = false;
    if (quiet) f.playFrom = t;
    if (ok) {
      f.missRun = 0;
      if (++f.count >= f.set) {
        f.sets++; f.count = 0;
        if (f.sets >= SETS) f.phase = "done";
        else { f.phase = "break"; f.breakUntil = t + BREAK_MS; f.breakWhy = "set"; }
      }
    } else {
      f.count = 0;
      if (++f.missRun >= MISS_BREAK) { f.missRun = 0; f.phase = "break"; f.breakUntil = t + BREAK_MS; f.breakWhy = "misses"; }
    }
    return { type: "rep", ok, cents, wrong: f.last.wrong, slide };
  }

  // After a shift the way in is a slide anyway (landing.js), so a progression across a shift is judged by its steady pitch
  const shiftedIn = (prev, cur) => !!(prev && prev.pos && cur.pos && prev.pos !== cur.pos);

  /**
   * One frame. t: ms; stable: the first steady pitch as a MIDI number, or null; sounding: whether any pitch is
   * heard now. judge (optional): (target, prev, from) → { cents, slide, wrong } once the target's try can be judged
   * from where it touched down (the app passes Landing.placeTry on the frames since `from`), or null while it can't
   * yet. Without it, or after a shift, a repetition is judged by its first steady pitch.
   * Returns what happened, or null: { type: "rep", ok, cents, wrong, slide } | "approach" | "wrong" |
   * "listen" (quiet after a repetition: listening again) | "tick" (a break counting down) | "breakEnd".
   */
  function step(f, t, stable, sounding, judge = null) {
    if (f.phase === "done") return null;
    if (f.phase === "break") { // nothing is scored during a break; afterwards it waits for quiet as after any repetition
      if (t < f.breakUntil) return { type: "tick" };
      f.phase = "quiet"; f.quietSince = null;
      return { type: "breakEnd" };
    }
    if (f.phase === "quiet") { // wait for the bow to stop, so one long note can't count twice
      if (sounding) { f.quietSince = null; return null; }
      if (f.quietSince === null) f.quietSince = t;
      if (t - f.quietSince < QUIET_MS) return null;
      f.phase = "play"; f.quietSince = null; f.playFrom = t;
      return { type: "listen" };
    }
    // The target was heard: judge where it touched down as soon as there's enough of it, even if the bow stops first
    if (f.judging) {
      const j = judge(f.steps[f.step], f.steps[f.step - 1] || null, f.playFrom);
      if (!j) return null;
      if (j.wrong !== null && f.wrong === null) f.wrong = j.wrong; // it touched down on another note and slid in
      return rep(f, t, j.wrong !== null ? null : j.cents, false, j.wrong !== null ? null : j.slide);
    }
    // Playing. A wrong note and then stopping is a miss: no need to land the target to find out.
    if (f.wrong !== null) {
      if (sounding) f.quietSince = null;
      else if (f.quietSince === null) f.quietSince = t;
      else if (t - f.quietSince >= QUIET_MS) return rep(f, t, null, true);
    }
    if (stable === null) return null;
    const cur = f.steps[f.step], dev = (stable - cur.midi) * 100;
    if (Math.abs(dev) <= CAPTURE) {
      if (f.step < f.steps.length - 1) { f.step++; return { type: "approach" }; } // the approach note only has to be the right note
      if (!judge || shiftedIn(f.steps[f.step - 1], cur)) return rep(f, t, dev);
      f.judging = true;
      return step(f, t, stable, sounding, judge);
    }
    const prev = f.steps[f.step - 1];
    if (prev && Math.abs(stable - prev.midi) * 100 <= CAPTURE) return null; // still on the approach note
    if (f.steps.length > 1 && f.step === 0) return null; // anything before the approach note isn't part of the repetition
    if (f.wrong === null) { f.wrong = Math.round(stable); return { type: "wrong", midi: f.wrong }; }
    return null;
  }

  /**
   * The player changed the setting during a fix. Finished sets stay finished and the clean repetitions of the
   * current set are kept, but a set is only ever filled by a repetition: at least one more clean one is needed.
   */
  function resize(f, n) {
    f.set = setSize(n);
    if (f.count >= f.set) f.count = f.set - 1;
    return f.set;
  }

  /**
   * The note for the screen: the card with its fingering, and what the tuner reads the pitch against. pitch: what is
   * heard now (MIDI) or null. A note that has just been accepted stays there for as long as it still sounds: the
   * first note of a progression until the player leaves it, the target until the bow stops. Only then does the
   * screen move on, so a note that isn't finished is never shown against the next one. In a break it is the same:
   * the target while it still sounds, then the first note of the next try. When the fix is done it is the target.
   * It is always a note of the fix, so the card's name and fingering can never belong to two different notes.
   * It changes nothing about what is scored.
   * → { it, held, early }. held: `it` was accepted and is still sounding. early: the player is already playing
   * something else while the app still waits for the bow to stop (QUIET_MS), so what they play is not being
   * listened to; the screen should say so. (Never in a break or when done: the panel already says to rest.)
   */
  function showing(f, pitch) {
    const hears = (it, other) => pitch !== null && Math.abs(pitch - it.midi) * 100 <= CAPTURE && !(other && Math.abs(pitch - other.midi) < Math.abs(pitch - it.midi));
    const first = f.steps.length > 1 ? f.steps[0] : null;
    if (f.phase === "done") return { it: f.target, held: hears(f.target, first), early: false };
    if (f.phase === "quiet" || f.phase === "break") return hears(f.target, first) ? { it: f.target, held: true, early: false } : { it: f.steps[0], held: false, early: f.phase === "quiet" && pitch !== null };
    const prev = f.steps[f.step - 1], cur = f.steps[f.step];
    return prev && hears(prev, cur) ? { it: prev, held: true, early: false } : { it: cur, held: false, early: false };
  }

  const clean = (f) => f.reps.filter((r) => r.ok).length;
  const misses = (f) => f.reps.length - clean(f);
  const done = (f) => f.sets >= SETS;

  // ---------- The fix log (DB.fixes) ----------
  // Newest first, each with t (its id: sync merges the list record by record), kept 90 days, at most 200
  const KEEP = 200, KEEP_DAYS = 90, DAY_MS = 86400000;
  const prune = (list, now) => (list || []).filter((r) => r.t >= now - KEEP_DAYS * DAY_MS).sort((a, b) => b.t - a.t).slice(0, KEEP);

  /** A finished (or stopped) fix → a log record; null when no repetition was played. name: MIDI → note name. */
  function record(f, now, name = String) {
    if (!f.reps.length) return null;
    const tg = f.target, from = f.steps.length > 1 ? f.steps[0] : null;
    return { t: now, key: tg.key, note: name(tg.midi), string: tg.string, finger: tg.finger, pos: tg.pos || null, kind: f.kind,
      ...(from ? { from: name(from.midi), fromString: from.string } : {}),
      tol: f.tol, set: f.set, watchAvg: Math.round(f.avg), clean: clean(f), misses: misses(f), done: done(f),
      reps: f.reps.map((r) => ({ c: r.c, ok: r.ok, ...(r.wrong !== undefined ? { wrong: name(r.wrong) } : {}), ...(r.s !== undefined ? { s: r.s } : {}) })) };
  }
  const add = (list, rec, now) => (rec ? prune([rec, ...(list || []).filter((r) => r.t !== rec.t)], now) : prune(list, now));

  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  /** Finished fixes of a note today, for the Watch line ("Fixed 2× today"). */
  const doneToday = (list, key, now) => (list || []).filter((r) => r.key === key && r.done && sameDay(r.t, now)).length;

  const api = { WATCH_CENTS, WATCH_SIDE, WATCH_MIN, SET, SET_MIN, SET_MAX, SETS, BREAK_MS, QUIET_MS, MISS_BREAK, CAPTURE, KEEP, KEEP_DAYS,
    watchOut, approach, setSize, start, step, resize, showing, clean, misses, done, record, add, prune, doneToday };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Fix = api;
})(this);
