// Rhythm drills: line a performance up with the written rhythm, then measure what a teacher listens for:
// when each note starts, how long it sounds, dotted pairs, long notes, and runs of repeated short notes.
// Works in the browser (window.Rhythm) and in Node (module.exports) for testing.
(function (root) {
  const EPS = 1e-6, LONG = 1.5; // notes of 1½ beats or more are also judged on how long they sound
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const median = (a) => { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
  const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };

  const VALUES = [[0.25, "16th"], [1 / 3, "triplet 8th"], [0.5, "8th"], [0.75, "dotted 8th"], [1, "quarter"], [1.5, "dotted quarter"], [2, "half"], [3, "dotted half"], [4, "whole"]];
  // unit: the note that gets one beat (4 = quarter, 8 = 8th, in 3/8 and 6/8)
  const valueName = (b, unit = 4) => { const v = VALUES.find(([x]) => Math.abs(x - (b * 4) / unit) < 0.01); return v ? v[1] : `${fmtBeats(b)}-beat`; };
  const FRACTIONS = [[0, ""], [0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"]];
  // Written lengths as fractions (1½), measured ones to one decimal (1.6)
  function fmtBeats(b) {
    const w = Math.floor(b + EPS), f = FRACTIONS.find(([x]) => Math.abs(b - w - x) < 0.01);
    if (!f) return String(Math.round(b * 100) / 100);
    return (w || !f[1] ? String(w) : "") + f[1];
  }
  const fmt1 = (b) => b.toFixed(1);

  // ---------- The click ----------
  // More clicks help at a slow tempo, but once they come closer together than 200–250 ms they get in the way
  // (Repp 2003, J. Motor Behavior 35, 355–370). So 16ths up to ♩=60; not under triplets, which they'd cross.
  // When a beat is an 8th, that's up to ♪=120, and there's nothing between the beats but 16ths.
  const CLICKS = { 4: { 4: "16ths", 2: "8ths", 1: "beats" }, 8: { 2: "16ths", 1: "8ths" } }, WITH = 0.85, SUB_MS = 250;
  const clickName = (clicks, unit = 4) => CLICKS[unit][clicks];
  const inFours = (b) => Math.abs(b * 4 - Math.round(b * 4)) < 0.01;
  function finest(notes, bpm, unit = 4) {
    const per = 16 / unit; // 16ths in a beat
    return 60000 / bpm / per >= SUB_MS && notes.every((n) => inFours(n.at) && inFours(n.beats)) ? per : per / 2;
  }

  // A finished run moves the ladder one step at most. Two things are followed apart: how many clicks there are goes by
  // whether the notes stayed with the click (whatever their pitch), the speed by clean runs.
  // lad: { clicks, bpm, stay, off, passes, fails, best, gold, move }; run: { bpm, clicks, passed, share (notes on the
  // click), ownBpm (when it was judged on the player's own beat), tier, notes, unit }
  function ladder(lad, run) {
    const { bpm, clicks, passed } = run, onClick = run.share >= WITH, slow = !!run.ownBpm && run.ownBpm < bpm * 0.97;
    const L = { stay: 0, off: 0, passes: 0, fails: 0, ...lad };
    if (L.clicks !== clicks || L.bpm !== bpm) Object.assign(L, { clicks, bpm, stay: 0, off: 0, passes: 0, fails: 0 }); // it follows what was just played
    L.move = null;
    if (onClick) { L.stay++; L.off = 0; } else { L.off++; L.stay = 0; }
    if (passed) {
      L.best = Math.max(L.best || 0, slow ? Math.round(run.ownBpm) : bpm);
      if (run.tier === 3 && clicks === 1 && onClick) L.gold = Math.max(L.gold || 0, bpm); // the goal: with clicks on beats only
    }
    L.fails = passed ? 0 : L.fails + 1;
    L.passes = passed && !slow ? L.passes + 1 : 0; // even but behind the click isn't this tempo yet
    const go = (move, to) => Object.assign(L, { move, passes: 0, fails: 0 }, to);
    if (L.off >= 2 && clicks < finest(run.notes, bpm, run.unit)) go("more", { clicks: clicks * 2, stay: 0, off: 0 });
    else if (L.stay >= 3 && clicks > 1) go("fewer", { clicks: clicks / 2, stay: 0, off: 0 });
    else if (L.fails >= 2) go(bpm > 30 ? "slower" : "floor", { bpm: Math.max(30, Math.round(bpm * 0.92)) });
    else if (L.passes >= 3) { const to = Math.min(200, Math.max(bpm + 1, Math.round(bpm * 1.06))); go("faster", { bpm: to, clicks: Math.min(clicks, finest(run.notes, to, run.unit)) }); }
    return L;
  }

  // Which heard notes (if any) played each written note: a minimum-cost, in-order alignment. A match costs how far
  // off the beat it started (in beats, capped at 2), plus 1 for a wrong pitch; leaving a written note unplayed costs
  // 1, and an extra heard note 0.6. A bow change in the middle of a long note splits it in two, so a heard note can
  // also join the one before it on the same written note (0.3, or 2.3 if it starts after that note should be over).
  // Returns, per written note, the heard pieces that played it, or null.
  function align(exp, det, beatOf) {
    const n = exp.length, m = det.length, SKIP_E = 1, SKIP_D = 0.6, WRONG = 1, JOIN = 0.3;
    const grid = (v) => Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(v));
    const G = grid(0), M = grid(Infinity), gB = grid(0), mB = grid(0);
    for (let j = 1; j <= m; j++) { G[0][j] = j * SKIP_D; gB[0][j] = 2; }
    for (let i = 1; i <= n; i++) {
      G[i][0] = i * SKIP_E; gB[i][0] = 1;
      for (let j = 1; j <= m; j++) {
        const e = exp[i - 1], d = det[j - 1], p = det[j - 2];
        M[i][j] = G[i - 1][j - 1] + Math.min(2, Math.abs(beatOf(d) - e.at)) + (d.midi === e.midi ? 0 : WRONG);
        if (p && d.midi === e.midi && p.midi === e.midi && d.t - (p.t + p.dur) < 150) {
          const c = M[i][j - 1] + JOIN + (beatOf(d) > e.at + e.beats - 0.1 ? 2 : 0);
          if (c < M[i][j]) { M[i][j] = c; mB[i][j] = 1; }
        }
        const c1 = G[i - 1][j] + SKIP_E, c2 = G[i][j - 1] + SKIP_D;
        if (M[i][j] <= c1 && M[i][j] <= c2) G[i][j] = M[i][j]; else if (c1 <= c2) { G[i][j] = c1; gB[i][j] = 1; } else { G[i][j] = c2; gB[i][j] = 2; }
      }
    }
    const parts = exp.map(() => []);
    for (let i = n, j = m, inM = false; i > 0 || j > 0;) {
      if (inM) { parts[i - 1].unshift(det[j - 1]); if (mB[i][j]) j--; else { i--; j--; inM = false; } }
      else if (gB[i][j] === 1) i--;
      else if (gB[i][j] === 2) j--;
      else inM = true;
    }
    return parts.map((ps) => (ps.length ? ps : null));
  }

  // The beat the player kept, when it wasn't the click's: a straight line through their note starts (a little faster or
  // slower than the click), which may jump where they came in early or late and then carried on evenly from there.
  // pts: [{ at (written start, beats), ms (start against the click) }] in order. Every note off the line costs 1 and a
  // jump a bit more, so it takes two notes or more to believe one. The note at a jump is itself a miss; the ones after
  // it aren't. → { stretch (own beat ÷ the click's), dev: [ms from the own beat, per point], jumps: [indexes], fit (notes on it) }
  // or null when the click explains the run about as well, or nothing does.
  const PULSE = { max: 0.1, step: 0.0025, minNotes: 6, jump: 1.3, tempo: 0.5, fit: 0.6 };
  function ownPulse(pts, { beatMs, tolMs }) {
    const n = pts.length;
    if (n < PULSE.minNotes) return null;
    const near = (d) => (Math.abs(d) <= tolMs ? 0.2 * (d / tolMs) ** 2 : 1);
    let best = null;
    for (let k = Math.round(-PULSE.max / PULSE.step); k <= Math.round(PULSE.max / PULSE.step); k++) {
      const st = k * PULSE.step, r = pts.map((p) => p.ms - st * p.at * beatMs);
      // cost[j]: the cheapest way to explain the notes so far with the beat now sitting where note j puts it
      let cost = r.map((phase) => near(r[0] - phase) + (Math.abs(phase + st * pts[0].at * beatMs) > Math.max(tolMs, beatMs / 4) ? PULSE.jump : 0));
      const from = [];
      for (let i = 1; i < n; i++) {
        let lo = 0;
        for (let j = 1; j < n; j++) if (cost[j] < cost[lo]) lo = j;
        const back = [];
        cost = r.map((phase, j) => {
          const d = near(r[i] - phase), jump = d < 1 ? cost[lo] + PULSE.jump + d : Infinity;
          back[j] = jump < cost[j] + d ? lo : j;
          return Math.min(jump, cost[j] + d);
        });
        from.push(back);
      }
      let end = 0;
      for (let j = 1; j < n; j++) if (cost[j] < cost[end]) end = j;
      const total = cost[end] + (k ? PULSE.tempo : 0);
      if (best && best.total <= total + 1e-9 && !(Math.abs(best.total - total) < 1e-9 && Math.abs(st) < Math.abs(best.stretch - 1))) continue;
      const phase = Array(n), jumps = [];
      for (let i = n - 1, j = end; i >= 0; i--) { phase[i] = r[j]; if (i && from[i - 1][j] !== j) { jumps.unshift(i); j = from[i - 1][j]; } }
      best = { total, stretch: 1 + st, r, phase, jumps };
    }
    // At a jump, how far off the note was is measured from where the beat was before it
    const dev = best.r.map((x, i) => x - best.phase[best.jumps.includes(i) ? i - 1 : i]);
    const fit = dev.filter((d) => Math.abs(d) <= tolMs).length, click = pts.filter((p) => Math.abs(p.ms) <= tolMs).length;
    return fit >= click + 2 && fit >= PULSE.fit * n ? { stretch: best.stretch, dev, jumps: best.jumps, fit } : null;
  }

  // exp: the written notes [{ midi, at, beats, ... }] (at = start in beats from the first downbeat)
  // det: heard notes from PieceIO.segment [{ t, dur, midi, cents }] (ms, on the detector's clock)
  // o: t0 (time of the first downbeat as heard), beatMs, lat (click → detected delay), tol (¢), tolMs, holdFrac, total (beats), unit
  function score(exp, det, o) {
    const { t0, beatMs, lat = 0, tol = 25, tolMs = 100, holdFrac = 0.85 } = o;
    const total = o.total !== undefined ? o.total : Math.max(...exp.map((e) => e.at + e.beats));
    const beatOf = (d) => (d.t - lat - t0) / beatMs;
    const start = Math.min(0, ...exp.map((e) => e.at)); // a pickup starts before the first downbeat
    const heard = det.filter((d) => beatOf(d) > start - 0.75 && beatOf(d) < total + 0.5);
    const match = align(exp, heard, beatOf);
    const judge = (x) => Object.assign(x, { onTime: Math.abs(x.timing) <= tolMs, held: x.beats < LONG - EPS || x.heldBeats >= holdFrac * x.beats });
    const notes = exp.map((e, k) => {
      const ps = match[k], last = ps && ps[ps.length - 1];
      const d = ps && { t: ps[0].t, dur: last.t + last.dur - ps[0].t, midi: ps[0].midi, cents: (ps.find((x) => x.cents !== null && x.cents !== undefined) || {}).cents };
      const base = { k, item: e, beats: e.beats, onBeat: null, timing: null, clickMs: null, cents: null, wrong: null, heldBeats: null, lastedBeats: null };
      if (!d) return { ...base, inTune: false, onTime: false, held: false, ok: false, missed: true };
      const right = d.midi === e.midi, onBeat = beatOf(d), timing = (onBeat - e.at) * beatMs;
      const cents = right && d.cents !== null && d.cents !== undefined ? d.cents : null;
      const inTune = right && (cents === null || Math.abs(cents) <= tol); // too short to measure: not held against it
      return judge({ ...base, onBeat, timing, clickMs: timing, cents, wrong: right ? null : d.midi, heldBeats: d.dur / beatMs, sounded: d.dur / beatMs, inTune, missed: false });
    });
    // How long each note lasted: from its start to the start of the note written straight after it
    notes.forEach((x, k) => {
      const nx = notes[k + 1];
      if (x.onBeat !== null && nx && nx.onBeat !== null && Math.abs(exp[k].at + exp[k].beats - exp[k + 1].at) < EPS) x.lastedBeats = nx.onBeat - x.onBeat;
    });
    // Not with the click, but even: each note counts from the beat the player kept, and lengths are in that beat.
    // clickMs and sounded stay in the click's
    const heardNotes = notes.filter((x) => !x.missed), onClick = heardNotes.filter((x) => x.onTime).length;
    const own = onClick >= WITH * notes.length ? null : ownPulse(heardNotes.map((x) => ({ at: x.item.at, ms: x.clickMs })), { beatMs, tolMs });
    if (own) heardNotes.forEach((x, i) => { x.timing = own.dev[i]; x.heldBeats /= own.stretch; if (x.lastedBeats !== null) x.lastedBeats /= own.stretch; judge(x); });
    for (const x of heardNotes) x.ok = x.wrong === null && x.inTune && x.onTime && x.held;
    const summary = summarize(notes, o.unit), bpm = 60000 / beatMs;
    summary.onClick = onClick;
    summary.pulse = own && { bpm: bpm / own.stretch, pct: Math.round((1 / own.stretch - 1) * 100), on: own.fit, endBeats: heardNotes[heardNotes.length - 1].clickMs / beatMs,
      jumps: own.jumps.map((i) => ({ k: heardNotes[i].k, label: heardNotes[i].item.label, at: heardNotes[i].item.at, ms: own.dev[i] })).filter((j) => Math.abs(j.ms) > tolMs) };
    return { notes, summary };
  }

  function summarize(notes, unit = 4) {
    const heard = notes.filter((x) => x.onBeat !== null);
    const group = (list, f) => { const g = new Map(); for (const x of list) { const k = f(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); } return [...g].sort((a, b) => a[0] - b[0]); };
    // Each written length: the median time it actually lasted
    const values = group(notes.filter((x) => x.lastedBeats !== null), (x) => x.beats).map(([beats, g]) => ({ beats, n: g.length, lasted: median(g.map((x) => x.lastedBeats)) }));
    // Dotted pairs: a note 3× as long as the one straight after it. 3 : 1 is exact; a triplet feel is 2 : 1
    const pairs = [];
    notes.forEach((a, k) => {
      const b = notes[k + 1];
      if (b && a.lastedBeats !== null && b.lastedBeats !== null && Math.abs(a.beats - 3 * b.beats) < EPS) pairs.push({ k, short: b.beats, ratio: a.lastedBeats / b.lastedBeats });
    });
    const dotted = pairs.length ? { n: pairs.length, short: median(pairs.map((p) => p.short)), ratio: median(pairs.map((p) => p.ratio)), pairs } : null;
    // Long notes, by length: how long they sounded, and how long until the next note came
    const long = group(heard.filter((x) => x.beats >= LONG - EPS), (x) => x.beats).map(([beats, g]) => {
      const lasted = g.filter((x) => x.lastedBeats !== null).map((x) => x.lastedBeats);
      return { beats, n: g.length, held: mean(g.map((x) => x.heldBeats)), lasted: lasted.length ? mean(lasted) : null, cutShort: g.filter((x) => !x.held).length };
    });
    // Runs of 3 or more equal short notes (8ths and shorter): do they rush, are they even?
    const runs = [];
    for (let k = 0; k < notes.length;) {
      let j = k;
      while (j + 1 < notes.length && Math.abs(notes[j + 1].beats - notes[k].beats) < EPS && notes[j].lastedBeats !== null) j++;
      if ((notes[k].beats * 4) / unit <= 0.5 + EPS && j - k + 1 >= 3) runs.push({ beats: notes[k].beats, iois: notes.slice(k, j).map((x) => x.lastedBeats) });
      k = j + 1;
    }
    const evenRuns = group(runs, (r) => r.beats).map(([beats, g]) => { const iois = g.flatMap((r) => r.iois); return { beats, n: iois.length, lasted: mean(iois), unevenPct: Math.round((sd(iois) / beats) * 100) }; });
    return { count: notes.length, meanOnsetMs: heard.length ? mean(heard.map((x) => (x.clickMs === undefined ? x.timing : x.clickMs))) : null, values, dotted, long, evenRuns };
  }

  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  const pct = (x) => `${Math.round(x * 100)}%`;
  // Where a note is in the drill, as it's counted: bar 2, “3 &”
  const SYL = [[0, ""], [0.25, " e"], [0.5, " &"], [0.75, " a"]];
  const place = (at, bar) => { const b = ((at % bar) + bar) % bar, w = Math.floor(b + EPS), f = SYL.find(([x]) => Math.abs(b - w - x) < 0.01); return `${at < -EPS ? "the pickup" : `bar ${Math.floor(at / bar + EPS) + 1}`}, “${w + 1}${f ? f[1] : ""}”`; };
  // How the run sat against the click: with it, or even on a beat of its own
  function clickTips(s, o) {
    const p = s.pulse, n = s.count, out = [];
    if (!p) return s.onClick !== undefined && s.onClick >= WITH * n ? [`✓ With the click: ${s.onClick} of ${n} notes started on it.`] : out;
    const pct = Math.abs(p.pct), how = pct ? `${pct}% ${p.pct > 0 ? "fast" : "slow"}` : "", even = p.on >= WITH * n, end = Math.abs(p.endBeats);
    const drift = pct && end >= 0.15 ? ` By the end you were ${fmt1(end)} beats ${p.endBeats < 0 ? "ahead of" : "behind"} the click.` : "";
    if (even) out.push(`<b>Even, ${how ? `but ${how}` : p.jumps.length ? `except at ${p.jumps.length > 1 ? `${p.jumps.length} spots` : "one spot"}` : "but not with the click"}.</b> ${p.on} of ${n} notes kept one steady beat${pct ? `, at ${o.unit === 8 ? "♪" : "♩"}=${Math.round(p.bpm)} instead of ${o.bpm || Math.round(p.bpm * (1 + p.pct / 100))}` : ""}.${drift} The rhythm is right: the notes are timed against your own beat here.${p.pct || !p.jumps.length ? " " : ""}${p.pct > 0 ? "To stay with the click, count out loud and wait for it: the note starts on the click, not when you're ready." : p.pct < 0 ? "To stay with the click, have the next finger down before it comes." : p.jumps.length ? "" : "Listen to a bar of clicks and count out loud before you come in."}`);
    else out.push(`<b>${how ? `${cap(how)}, and not even yet.` : "Not with the click, and not even yet."}</b> ${p.on} of ${n} notes fit one steady beat. They're timed against that beat here, not the click.`);
    for (const j of [...p.jumps].sort((a, b) => Math.abs(b.ms) - Math.abs(a.ms)).slice(0, 2)) out.push(`<b>${j.label} (${place(j.at, o.bar || 4)}) came ${Math.round(Math.abs(j.ms))} ms ${j.ms < 0 ? "early" : "late"}</b>, and you carried on evenly from there. So that's the one spot to fix: ${j.ms < 0 ? "the note before it was cut short" : "you waited before it"}.`);
    return out;
  }
  // Coaching from a summary, most important first. o: holdFrac, tolMs, bpm, bar, unit
  function tips(s, o = {}) {
    const out = clickTips(s, o), holdFrac = o.holdFrac || 0.85, tolMs = o.tolMs || 100, plural = (b) => `${valueName(b, o.unit)} notes`;
    const worst = s.long.filter((g) => g.beats >= 2).map((g) => ({ ...g, frac: Math.min(g.held / g.beats, g.lasted !== null ? g.lasted / g.beats : 1) })).sort((a, b) => a.frac - b.frac)[0];
    if (worst) {
      const name = `${plural(worst.beats)} (${fmtBeats(worst.beats)} beats)`;
      if (worst.lasted !== null && worst.lasted < worst.beats * 0.92)
        out.push(`<b>${cap(name)} are too short:</b> the next note came after ${fmt1(worst.lasted)} beats instead of ${fmtBeats(worst.beats)}. You're moving on early. Count every click inside the note and move on only on the click after its last beat.`);
      else if (worst.held < worst.beats * holdFrac)
        out.push(`<b>${cap(name)} fade out early:</b> they sounded for ${fmt1(worst.held)} of ${fmtBeats(worst.beats)} beats. The next note waited, but the sound stopped. Keep the bow moving to the very end: use a slower bow so it lasts, and change bow right on the click.`);
      else if (worst.cutShort) out.push(`<b>${worst.cutShort} of ${worst.n} ${name} ${worst.cutShort > 1 ? "were" : "was"} cut short.</b> The rest lasted. Keep the bow moving to the end of each one.`);
      else out.push(`✓ ${cap(name)} held for their full length (${fmt1(worst.held)} of ${fmtBeats(worst.beats)} beats).`);
    }
    // Long notes shrinking next to short ones: each length as a share of what it should be
    const v = s.values;
    if (v.length >= 2) {
      const lo = v[0], hi = v.filter((g) => g.beats >= 2).sort((a, b) => a.lasted / a.beats - b.lasted / b.beats)[0];
      const rLo = lo.lasted / lo.beats, rHi = hi ? hi.lasted / hi.beats : 1;
      if (hi && rHi < 0.95 && rHi < rLo - 0.1)
        out.push(`<b>Long notes shrink next to short ones.</b> Your ${plural(lo.beats)} lasted ${pct(rLo)} of their length, your ${plural(hi.beats)} only ${pct(rHi)}. Long notes need the most counting: keep hearing the clicks go by inside them.`);
    }
    if (s.dotted) {
      const r = s.dotted.ratio, count = s.dotted.short >= 0.5 - EPS ? `“1 (2) &” and play the short note on the “&”` : `“1 e & a” and play the short note on the “a”`;
      if (r < 2.5) out.push(`<b>Dotted rhythm too even:</b> long : short came out ${fmt1(r)} : 1 instead of 3 : 1, closer to a triplet, so the short note comes early. Count ${count}, as late as you dare: it leads into the next note.`);
      else if (r > 3.6) out.push(`<b>Over-dotted:</b> long : short came out ${fmt1(r)} : 1 instead of 3 : 1, so the short note is late and clipped. Give it its full ${valueName(s.dotted.short, o.unit)}.`);
      else out.push(`✓ Dotted rhythm at ${fmt1(r)} : 1 (3 : 1 is exact).`);
    }
    for (const g of s.evenRuns) {
      if (g.lasted < g.beats * 0.9) out.push(`<b>Repeated ${plural(g.beats)} rush:</b> each lasted ${pct(g.lasted / g.beats)} of its length. Play them with the click, not ahead of it, and keep each bow the same length.`);
      else if (g.unevenPct > 15) out.push(`<b>Repeated ${plural(g.beats)} are uneven</b> (they vary by ${g.unevenPct}% of their length). Keep each bow stroke the same length and speed.`);
    }
    const m = s.meanOnsetMs;
    if (!s.pulse && m !== null && Math.abs(m) > tolMs * 0.5) out.push(`Overall you're <b>${m > 0 ? "dragging" : "rushing"}</b>: notes start ${Math.abs(m).toFixed(0)} ms ${m > 0 ? "after" : "before"} the click on average.`);
    return out;
  }

  // The summary for reports, rounded
  const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100);
  const report = (s, clicks) => ({
    clicksPerBeat: clicks, meanOnsetMs: s.meanOnsetMs === null ? null : Math.round(s.meanOnsetMs), ...(s.onClick === undefined ? {} : { notesOnClick: s.onClick }),
    ownBeat: s.pulse ? { bpm: Math.round(s.pulse.bpm * 10) / 10, pctFaster: s.pulse.pct, notesOnIt: s.pulse.on, jumps: s.pulse.jumps.map((j) => ({ note: j.k + 1, ms: Math.round(j.ms) })) } : null,
    dotted: s.dotted && { pairs: s.dotted.n, ratio: r2(s.dotted.ratio) },
    longNotes: s.long.map((g) => ({ beats: r2(g.beats), count: g.n, heldBeats: r2(g.held), lastedBeats: r2(g.lasted), cutShort: g.cutShort })),
    values: s.values.map((g) => ({ beats: r2(g.beats), count: g.n, lastedBeats: r2(g.lasted) })),
    evenRuns: s.evenRuns.map((g) => ({ beats: r2(g.beats), count: g.n, lastedBeats: r2(g.lasted), unevenPct: g.unevenPct })),
  });

  // Written rhythm (top lane) and, after a run, what was played (bottom lane: from where the note started, for as
  // long as it sounded), one row per few bars, with the count underneath.
  // o: total, bar, pickup (beats before the first bar line), clicks (per beat: 2 = show the “&”s, 4 = “e & a”), results (score().notes), cur (index to outline), label(item), unit
  function lanes(exp, o) {
    const W = 660, L = 8, RH = o.results ? 70 : 52, bars = Math.max(1, Math.ceil(o.total / o.bar - EPS));
    const perRow = o.bar * Math.min(4, bars), rows = Math.max(1, Math.ceil(o.total / perRow - EPS));
    // A pickup goes left of the first row's first bar line; the other rows leave that room empty, so the bars line up
    const lead = o.pickup || 0, pw = (W - 2 * L) / (perRow + lead), px = (b, r) => L + (b - r * perRow + lead) * pw, rowOf = (b) => Math.max(0, Math.floor(b / perRow + EPS));
    const at = (b) => { const r = Math.min(rows - 1, rowOf(b)); return { r, x: px(b, r) }; };
    // A span of beats, split where it runs over the end of a row
    const spans = (b0, b1) => {
      const out = [];
      for (let b = b0; b < b1 - EPS;) { const r = rowOf(b), end = Math.min(b1, (r + 1) * perRow); out.push({ r, x: px(b, r), w: (end - b) * pw }); b = end; }
      return out;
    };
    const inHalves = (b) => Math.abs(b * 2 - Math.round(b * 2)) < EPS;
    let h = "";
    for (let r = 0; r < rows; r++) {
      const y = r * RH, n = Math.min(perRow, o.total - r * perRow);
      const per = o.clicks || 1;
      for (let b = r ? 0 : -Math.floor(lead * per + EPS) / per; b <= n + EPS; b += 1 / per) {
        const x = px(b, 0), whole = Math.abs(b - Math.round(b)) < EPS, down = whole && Math.round(b) % o.bar === 0;
        h += `<line x1="${x}" x2="${x}" y1="${y + 2}" y2="${y + RH - 16}" stroke="var(--${down ? "muted" : "line"})" stroke-width="${down ? 1.2 : whole ? 0.8 : inHalves(b) ? 0.5 : 0.3}"${whole ? "" : ' stroke-dasharray="2 3"'}/>`;
        if (b < n - EPS) h += `<text x="${x + 3}" y="${y + RH - 5}" font-size="${whole ? 10 : o.clicks === 4 ? 7.5 : 9}" fill="var(--muted)">${whole ? (Math.round(b + o.bar) % o.bar) + 1 : inHalves(b) ? "&amp;" : (b + o.bar) % 1 < 0.5 ? "e" : "a"}</text>`;
      }
    }
    exp.forEach((e, k) => {
      const res = o.results && o.results[k];
      const stroke = k === o.cur ? "var(--accent)" : res && res.missed ? "var(--bad)" : "var(--line)";
      for (const s of spans(e.at, e.at + e.beats)) {
        const y = s.r * RH + 4;
        h += `<rect x="${s.x + 1}" y="${y}" width="${Math.max(2, s.w - 2)}" height="20" rx="4" fill="var(--panel-2)" stroke="${stroke}" stroke-width="${k === o.cur ? 2 : 1}"${res && res.missed ? ' stroke-dasharray="4 3"' : ""}><title>${o.label(e)} · ${valueName(e.beats, o.unit)}</title></rect>`;
        if (s.w >= 26) h += `<text x="${s.x + 5}" y="${y + 14}" font-size="10.5" font-weight="700" fill="var(--ink)">${o.label(e)}</text>`;
      }
      if (!res || res.onBeat === null) return;
      const color = res.ok ? "var(--good)" : res.onTime && res.wrong === null && res.held ? "var(--near)" : "var(--bad)";
      const title = `${o.label(e)}: started ${res.clickMs > 0 ? "+" : ""}${res.clickMs.toFixed(0)} ms from the click, sounded ${fmt1(res.sounded)} of ${fmtBeats(e.beats)} beats${res.wrong !== null ? " (wrong note)" : ""}`;
      const start = Math.max(-lead, res.onBeat), end = Math.min(o.total, res.onBeat + res.sounded);
      for (const s of spans(start, end)) h += `<rect x="${s.x}" y="${s.r * RH + 30}" width="${Math.max(2, s.w)}" height="14" rx="3" fill="${color}" opacity=".85"><title>${title}</title></rect>`;
      const p = at(start);
      h += `<line x1="${p.x}" x2="${p.x}" y1="${p.r * RH + 27}" y2="${p.r * RH + 47}" stroke="${color}" stroke-width="2"/>`;
    });
    h += `<line id="rhHead" x1="0" x2="0" y1="0" y2="0" stroke="var(--accent)" stroke-width="2.5" opacity="0"/>`;
    const head = (b) => { const p = at(Math.max(-lead, Math.min(o.total, b))); return { x: p.x, y1: p.r * RH, y2: p.r * RH + RH - 16 }; };
    return { svg: `<svg class="rhythmChart" viewBox="0 0 ${W} ${rows * RH}" aria-label="Written rhythm${o.results ? " and what you played" : ""}">${h}</svg>`, head };
  }

  const api = { clickName, WITH, finest, ladder, ownPulse, score, summarize, tips, report, lanes, align, valueName, fmtBeats, LONG };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Rhythm = api;
})(this);
