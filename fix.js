// Watch line and Fix mode. Before a run, the Watch line names the note in the selected drill that has been
// landing off on the same side lately. From it, "Fix this note" and "Fix this progression" run Molly Gebrian's
// microbreaks on that spot (Learn Faster, Perform Better, OUP 2024, Appendix A, ch. 4): three clean repetitions,
// a 10-second break, three more; a repetition with an error starts the set over. Three is her number and the
// default; the player can set how many clean repetitions in a row fill a set (SET_MIN to SET_MAX).
// A repetition is clean like a Place mode try (landing.js): touched down within tolerance and not slid or
// adjusted 15¢ or more after; after a shift, where it settles (a shift's own slide is expected).
// "Fix my hand frame" runs the same sets on the four fingers around that note, in mixed orders, and judges the gaps
// between neighbouring fingers: a finger that is right on its own can still leave the next one out of place.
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

  // ---------- Fix my hand frame ----------
  // Mixed orders of the four fingers, never the scale up or down, so each finger is reached from different neighbours
  const ORDERS = [[2, 4, 1, 3], [3, 1, 4, 2], [1, 3, 2, 4], [4, 2, 3, 1], [2, 1, 4, 3], [1, 4, 2, 3], [3, 2, 4, 1], [3, 4, 1, 2]];
  const PAUSE_MS = 2000; // this long without a sound in the middle of a try drops it: it isn't a miss

  /**
   * The four fingers around a note: its string, its position. seq: the drill's notes, whose own notes are used where
   * they cover a finger (an accidental in the passage), the most frequent one first; natural(finger): the key's note
   * for a finger ("1" to "4"). → the notes for fingers 1–4, or null when they aren't a hand frame (an open string, a
   * stretched 4th finger, or two fingers on one pitch).
   */
  function frameOf(it, seq, natural) {
    if (!it || !it.pos || !/^[1-4]$/.test(it.finger)) return null;
    const own = (seq || []).filter((x) => x.string === it.string && x.pos === it.pos);
    const frame = ["1", "2", "3", "4"].map((f) => {
      if (f === it.finger) return it;
      const n = new Map();
      for (const x of own) if (x.finger === f) n.set(x.key, { x, n: ((n.get(x.key) || {}).n || 0) + 1 });
      const top = [...n.values()].sort((a, b) => b.n - a.n)[0];
      return top ? top.x : natural(f);
    });
    return frame.every((x, i) => x && (!i || (x.midi - frame[i - 1].midi >= 1 && x.midi - frame[i - 1].midi <= 4))) ? frame : null;
  }

  /**
   * The gaps of one hand frame. cents: how far off each of the four fingers was; frame: its notes; tol: ¢.
   * → { gaps: [{ lo, hi, err, step, ok }] (err: ¢ wider than it should be, − narrower; step: its semitones), hand (the
   * whole hand's offset, ¢), worst (the gap furthest off, or null), move (in that gap, the finger that is further
   * from where the other fingers put the hand), ok }. Clean: every gap and the whole hand within tol.
   */
  function judgeFrame(cents, frame, tol) {
    const s = [...cents].sort((a, b) => a - b), mid = (s[1] + s[2]) / 2, hand = mean(cents);
    const gaps = [0, 1, 2].map((i) => { const err = cents[i + 1] - cents[i]; return { lo: i, hi: i + 1, err, step: frame[i + 1].midi - frame[i].midi, ok: Math.abs(err) <= tol + 1e-6 }; });
    const w = gaps.reduce((a, b) => (Math.abs(b.err) > Math.abs(a.err) ? b : a)), worst = w.ok ? null : w;
    return { gaps, hand, worst, move: worst ? (Math.abs(cents[w.hi] - mid) >= Math.abs(cents[w.lo] - mid) ? w.hi : w.lo) : null, ok: !worst && Math.abs(hand) <= tol + 1e-6 };
  }

  /**
   * The hand frame of a run: per string and position, the average of each finger, and the gap furthest off.
   * notes: [{ item, cents }]. Both fingers of a gap need `min` landings. → { lo, hi (the notes), err, it (the finger
   * to fix), n } or null when no gap is off by more than tol.
   */
  function frameGap(notes, tol, min = 2) {
    const by = new Map();
    for (const { item: x, cents } of notes) {
      if (cents === null || cents === undefined || !x.pos || !/^[1-4]$/.test(x.finger)) continue;
      const k = `${x.string}${x.pos}`, g = by.get(k) || by.set(k, new Map()).get(k), e = g.get(x.key) || g.set(x.key, { x, c: [] }).get(x.key);
      e.c.push(cents);
    }
    let best = null;
    for (const g of by.values()) {
      const f = [...g.values()].filter((e) => e.c.length >= min).map((e) => ({ x: e.x, avg: mean(e.c), n: e.c.length }));
      for (const a of f) for (const b of f) {
        if (+b.x.finger !== +a.x.finger + 1 || b.x.midi - a.x.midi < 1 || b.x.midi - a.x.midi > 4) continue;
        const err = b.avg - a.avg;
        if (Math.abs(err) > tol && (!best || Math.abs(err) > Math.abs(best.err))) best = { lo: a.x, hi: b.x, err, it: Math.abs(b.avg) >= Math.abs(a.avg) ? b.x : a.x, n: Math.min(a.n, b.n) };
      }
    }
    return best;
  }

  /** A new hand frame fix: as start, with frame from frameOf. A repetition is the four fingers once each, in one of ORDERS. */
  function startFrame({ frame, target, tol, avg = 0, t = null, set = SET }) {
    const f = start({ kind: "note", target, tol, avg, t, set });
    return Object.assign(f, { kind: "frame", frame, order: 0, steps: ORDERS[0].map((n) => frame[n - 1]), landed: [], ended: null });
  }
  const restart = (f, phase) => { f.step = 0; f.landed = []; f.wrong = null; f.phase = phase; f.quietSince = null; };

  // One frame of a hand frame fix. land(target, prev, dev) → the cents to score for a note first heard steady at dev
  // (the app: where the finger touched down). → as step, and { type: "note", k } (a finger landed) | "order" (another
  // finger of the frame was played: the try starts over, not a miss) | "pause" (stopped in the middle: the same).
  function stepFrame(f, t, stable, sounding, land) {
    if (sounding) f.quietSince = null; else if (f.quietSince === null) f.quietSince = t;
    if (f.step && !sounding && t - f.quietSince >= PAUSE_MS) { restart(f, "play"); f.playFrom = t; return { type: "pause" }; }
    if (stable === null) return null;
    const cur = f.steps[f.step], prev = f.steps[f.step - 1] || null, off = (x) => Math.abs(stable - x.midi);
    const heard = f.frame.filter((x) => off(x) * 100 <= CAPTURE).sort((a, b) => off(a) - off(b))[0] || null;
    if (heard && heard === prev) return null; // still on the last one
    if (heard === cur) {
      const dev = (stable - cur.midi) * 100;
      f.landed.push(land ? land(cur, prev, dev) : dev);
      if (f.landed.length < f.steps.length) { f.step++; return { type: "note", k: f.step - 1 }; }
      f.ended = cur;
      const cents = f.frame.map((x) => f.landed[f.steps.indexOf(x)]), j = judgeFrame(cents, f.frame, f.tol);
      return tally(f, t, j.ok, { c: Math.round(cents[f.frame.indexOf(f.target)]), ok: j.ok, f: cents.map(Math.round) }, { cents: cents[f.frame.indexOf(f.target)], wrong: null, slide: null, fingers: cents, judged: j });
    }
    if (heard || off(cur) > 1.5) { // another finger, or nothing to do with this one (an open string)
      if (!f.step) return null; // before the first note: warming up
      f.ended = heard || cur; restart(f, "quiet");
      return { type: "order", midi: Math.round(stable) };
    }
    f.wrong = Math.round(stable); f.ended = cur; // the right finger, so far off that it's another note
    return tally(f, t, false, { c: null, ok: false, wrong: f.wrong }, { cents: null, wrong: f.wrong, slide: null, at: cur });
  }

  /** How the gap that was furthest off on the first try came out on the last: { lo, hi, first, last } or null. */
  function frameChange(f) {
    const tries = f.reps.filter((r) => r.f);
    if (f.kind !== "frame" || tries.length < 2) return null;
    const gap = (r, i) => r.f[i + 1] - r.f[i], a = tries[0], i = [0, 1, 2].reduce((m, k) => (Math.abs(gap(a, k)) > Math.abs(gap(a, m)) ? k : m), 0);
    return { lo: i, hi: i + 1, first: gap(a, i), last: gap(tries[tries.length - 1], i) };
  }

  // One repetition is over: clean or a miss. cents: where the target landed (null: stopped after a wrong note);
  // slide: how far it was then slid or adjusted (¢, 15 or more) or null. A slid landing is a miss, like in Place mode.
  // quiet: the player has already been quiet for QUIET_MS (stopped after a wrong note), so listen again at once.
  function rep(f, t, cents, quiet = false, slide = null) {
    const ok = cents !== null && f.wrong === null && slide === null && Math.abs(cents) <= f.tol + 1e-6;
    return tally(f, t, ok, { c: cents === null ? null : Math.round(cents), ok, ...(f.wrong !== null ? { wrong: f.wrong } : {}), ...(slide !== null ? { s: Math.round(slide) } : {}) }, { cents, wrong: f.wrong, slide }, quiet);
  }
  // Count it: sets, breaks, and when to listen again. entry: for the log; last: for the panel
  function tally(f, t, ok, entry, last, quiet = false) {
    f.reps.push(entry);
    f.last = { ok, ...last };
    if (f.kind === "frame") { // clean: the next order; a miss: the same one again
      if (ok) f.steps = ORDERS[++f.order % ORDERS.length].map((n) => f.frame[n - 1]);
      f.landed = [];
    }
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
    return { type: "rep", ok, cents: last.cents, wrong: last.wrong, slide: last.slide };
  }

  // After a shift the way in is a slide anyway (landing.js), so a progression across a shift is judged by its steady pitch
  const shiftedIn = (prev, cur) => !!(prev && prev.pos && cur.pos && prev.pos !== cur.pos);

  /**
   * One frame. t: ms; stable: the first steady pitch as a MIDI number, or null; sounding: whether any pitch is
   * heard now. judge (optional): (target, prev, from) → { cents, slide, wrong } once the target's try can be judged
   * from where it touched down (the app passes Landing.placeTry on the frames since `from`), or null while it can't
   * yet. Without it, or after a shift, a repetition is judged by its first steady pitch.
   * In a hand frame fix, judge is stepFrame's land instead.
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
    if (f.kind === "frame") return stepFrame(f, t, stable, sounding, judge);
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
    const first = f.steps.length > 1 ? f.steps[0] : null, last = f.kind === "frame" ? f.ended || f.steps[0] : f.target;
    if (f.phase === "done") return { it: f.target, held: hears(f.target, first), early: false };
    if (f.phase === "quiet" || f.phase === "break") return hears(last, first === last ? null : first) ? { it: last, held: true, early: false } : { it: f.steps[0], held: false, early: f.phase === "quiet" && pitch !== null };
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
    const tg = f.target, from = f.kind === "progression" ? f.steps[0] : null;
    return { t: now, key: tg.key, note: name(tg.midi), string: tg.string, finger: tg.finger, pos: tg.pos || null, kind: f.kind,
      ...(from ? { from: name(from.midi), fromString: from.string } : {}),
      ...(f.kind === "frame" ? { frame: f.frame.map((x) => name(x.midi)) } : {}),
      tol: f.tol, set: f.set, watchAvg: Math.round(f.avg), clean: clean(f), misses: misses(f), done: done(f),
      reps: f.reps.map((r) => ({ c: r.c, ok: r.ok, ...(r.wrong !== undefined ? { wrong: name(r.wrong) } : {}), ...(r.s !== undefined ? { s: r.s } : {}), ...(r.f ? { f: r.f } : {}) })) };
  }
  const add = (list, rec, now) => (rec ? prune([rec, ...(list || []).filter((r) => r.t !== rec.t)], now) : prune(list, now));

  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  /** Finished fixes of a note today, for the Watch line ("Fixed 2× today"). */
  const doneToday = (list, key, now) => (list || []).filter((r) => r.key === key && r.done && sameDay(r.t, now)).length;

  const api = { WATCH_CENTS, WATCH_SIDE, WATCH_MIN, SET, SET_MIN, SET_MAX, SETS, BREAK_MS, QUIET_MS, MISS_BREAK, CAPTURE, KEEP, KEEP_DAYS,
    ORDERS, PAUSE_MS, frameOf, judgeFrame, frameGap, startFrame, frameChange,
    watchOut, approach, setSize, start, step, resize, showing, clean, misses, done, record, add, prune, doneToday };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Fix = api;
})(this);
