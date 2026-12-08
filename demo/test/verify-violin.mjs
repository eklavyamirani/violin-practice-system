// Run: node demo/test/verify-violin.mjs. Violin through the verification tool (demo/runner/verify.mjs): the kit's
// notation for scripted playing, its probes, three cases from demo/test/fix-mode.mjs and fix-held.mjs done with
// subcommands only, as a check that the subcommands are enough to express them, and that a link out of the app
// (its Sources list has some) is stopped. Headless, about a minute.
// Everything it starts and writes is in a temporary folder (VERIFY_HOME).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseNotes, writePassage, noteName } from "../kit/audio/notes.mjs";
import kit from "../kit/kit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, "../runner/verify.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verify-violin-"));
const env = { ...process.env, VERIFY_HOME: path.join(tmp, "home"), VERIFY_SESSION: "" };
let n = 0;
const t = (name, f) => { f(); n++; console.log("ok", name); };
const v = (args) => { const r = spawnSync(process.execPath, [CLI, ...args, "--json"], { encoding: "utf8", env, timeout: 120000, killSignal: "SIGKILL" }); let json = null; try { json = JSON.parse(r.stdout); } catch (e) {} return { code: r.status, json, out: r.stdout + r.stderr }; };
const ok = (...args) => { const r = v(args); assert.equal(r.code, 0, `${args.join(" ")}: ${r.out}`); return r.json; };
const DRILL = "n:pattern:1:23@asc_desc"; // Stage 1, D string: the made-up player's Watch line is F♯4, approached from E4

try {
  // ---------- the notation (no browser) ----------
  t("notes: names, sharps and flats, cents, lengths, rests", () => {
    assert.deepEqual(parseNotes("E4:1.6 F#4+2:2 r:0.6"), [{ midi: 64, cents: 0, sec: 1.6 }, { midi: 66, cents: 2, sec: 2 }, { rest: 0.6 }]);
    assert.deepEqual(parseNotes("Bb3-12, f♯4−30:.8 A4 rest m66+5"), [{ midi: 58, cents: -12, sec: 0.75 }, { midi: 66, cents: -30, sec: 0.8 }, { midi: 69, cents: 0, sec: 0.75 }, { rest: 0.6 }, { midi: 66, cents: 5, sec: 0.75 }]);
    assert.deepEqual([60, 66, 69, 58].map(noteName), ["C4", "F♯4", "A4", "A♯3"]);
  });
  t("notes: a group is repeated, and groups nest", () => {
    assert.deepEqual(parseNotes("2x(E4 r:0.3)"), [{ midi: 64, cents: 0, sec: 0.75 }, { rest: 0.3 }, { midi: 64, cents: 0, sec: 0.75 }, { rest: 0.3 }]);
    assert.equal(parseNotes("D4 2x( E4 2x(F#4 r) ) A4").length, 1 + 2 * (1 + 4) + 1);
    assert.equal(parseNotes("3 x (E4)").length, 3);
  });
  t("notes: what is wrong is named, with how to write it", () => {
    const bad = (text, re) => assert.throws(() => parseNotes(text), re, text);
    bad("H4", /"H4" is not a note\. Write notes like E4/);
    bad("E4:0", /needs a length above 0/);
    bad("C9", /outside what a scripted violin plays/);
    bad("3x E4", /must be followed by a group in brackets/);
    bad("(E4)", /needs a count before it/);
    bad("2x(E4", /never closed/);
    bad("E4)", /without "\("/);
    bad("r:1", /no note in it/);
  });
  t("a passage becomes a WAV with a timeline of when each note sounds", () => {
    const file = path.join(tmp, "p.wav");
    const r = writePassage(file, parseNotes("E4:1 F#4+2:0.5 r:0.4 E4"), { leadIn: 0.5 });
    assert.deepEqual(r.timeline, [{ t: 0.5, seconds: 1, label: "E4", midi: 64, cents: 0 }, { t: 1.58, seconds: 0.5, label: "F♯4 +2¢", midi: 66, cents: 2 }, { t: 2.16, seconds: 0.4, rest: true }, { t: 2.56, seconds: 0.75, label: "E4", midi: 64, cents: 0 }]);
    assert.ok(Math.abs(r.seconds - (0.5 + 1.08 + 0.58 + 0.4 + 0.83 + 0.3)) < 0.01);
    assert.equal(fs.statSync(file).size, 44 + Math.ceil(r.seconds * 48000) * 2);
    assert.throws(() => writePassage(file, [{ midi: 64 }]), /needs midi and sec, or rest/);
    assert.throws(() => writePassage(file, { midi: 64 }), /a passage is a list/);
  });
  t("the kit's probes each have a sentence and an expression", () => {
    const names = Object.keys(kit.verify.probes);
    for (const k of ["drill", "drills", "watch", "fix", "screen", "hears", "fixes", "settings", "progress"]) assert.ok(names.includes(k), k);
    for (const p of Object.values(kit.verify.probes)) assert.ok(p.about.length > 20 && typeof p.expr === "string");
    assert.match(kit.verify.audioHelp, /E4:1\.6 F#4\+2:2 r:0\.6/);
  });

  // ---------- through the tool ----------
  let W;
  t("start, choose a drill, read its Watch line", () => {
    const s = ok("start", "--max-minutes", "6");
    assert.equal(s.app, "violin");
    assert.ok(ok("eval", "@drills").value.some((d) => d.id === DRILL && d.watch));
    ok("eval", `selectEx(${JSON.stringify(DRILL)})`);
    W = ok("eval", "@watch").value;
    assert.equal(W.shown, true); assert.deepEqual(W.buttons, ["#fixNoteBtn", "#fixMoveBtn"]);
    assert.equal(W.target.note, "F♯4"); assert.equal(W.from.note, "E4"); assert.match(W.chip, /[↑↓]/);
    assert.match(ok("read", "#watchOut").text, /^👀 Watch F♯4 \(D string, finger 2\): your last \d+ landings averaged [+−]\d+¢ (sharp|flat)\. Aim a hair (lower|higher)/);
    assert.equal(ok("eval", "@fix").value, null); assert.equal(ok("eval", "@hears").value, null);
  });
  let before;
  t("Fix this progression with both notes held: three clean tries, and the screen never leaves a note that still sounds", () => {
    before = ok("eval", "@progress").value;
    // (fix-mode.mjs check 13 and fix-held.mjs's first case: each note is held long after the app has accepted it)
    const a = ok("audio", "play", "--notes", "3x(E4+5:1.6 F#4+2:2 r:0.7)", "--lead-in", "1.2");
    assert.equal(a.queued, true); assert.equal(a.timeline.filter((x) => !x.rest).length, 6);
    assert.match(ok("click", "#fixMoveBtn").text, /Fix this progression E4 → F♯4/);
    ok("watch", "start", "@screen");
    ok("watch", "start", "({ phase: fix.phase, step: fix.step, tries: fix.reps.length })", "--name", "fix", "--when", "fix");
    ok("wait", "--for", 'fix && fix.phase === "break"', "--timeout", "30");
    const f = ok("eval", "@fix").value;
    assert.deepEqual([f.kind, f.phase, f.breakWhy, f.tries, f.clean, f.misses, f.sets], ["progression", "break", "set", 3, 3, 0, 1]);
    assert.ok(f.reps.every((r) => r.ok && Math.abs(r.c - 2) <= 3));
    const rows = ok("watch", "stop").rows.map((r) => ({ ...r.value, frames: r.frames }));
    const frames = (list) => list.reduce((s, r) => s + r.frames, 0);
    const onE = rows.filter((r) => r.hears === "E4"), onF = rows.filter((r) => r.hears === "F♯4");
    assert.ok(frames(onE) >= 150 && frames(onF) >= 200, `E4 ${frames(onE)} frames, F♯4 ${frames(onF)} frames`);
    assert.deepEqual(onE.filter((r) => r.card !== "E4" || !/In tune ✓/.test(r.tuner)), [], "while E4 sounds, the card is E4 and in tune");
    assert.deepEqual(onF.filter((r) => r.card !== "F♯4" || !/✓/.test(r.tuner)), [], "while F♯4 sounds, the card is F♯4 and in tune");
    assert.ok(frames(onF.filter((r) => /That one is counted\. Stop the bow/.test(r.line))) >= 150, "a counted note that is still held says so");
    assert.ok(!rows.some((r) => /Flat|Sharp/.test(r.tuner) && (r.hears === "E4" || r.hears === "F♯4")));
    const phases = ok("watch", "stop", "--name", "fix").rows.map((r) => `${r.value.phase}${r.value.step}:${r.value.tries}`);
    assert.deepEqual(phases, ["play0:0", "play1:0", "quiet0:1", "play0:1", "play1:1", "quiet0:2", "play0:2", "play1:2", "break0:3"]);
  });
  t("the Fix panel's setting: − makes it two clean tries in a row, at once and for the next fix", () => {
    assert.equal(ok("read", "#fixSetVal").text, "3");
    assert.equal(ok("click", 'role=button[name="One fewer clean try in a row"]').matches, 1);
    assert.equal(ok("read", "#fixSetVal").text, "2");
    assert.equal(ok("eval", "@fix").value.cleanInARow, 2); assert.equal(ok("eval", "@settings").value.fixSet, 2);
    assert.match(ok("read", "#fixPanel").text, /Clean tries in a row/);
    ok("click", "#fixStop");
    assert.equal(ok("eval", "@fix").value, null);
    const log = ok("eval", "@fixes").value;
    assert.equal(log.length, 1); assert.equal(log[0].kind, "progression"); assert.equal(log[0].clean, 3); assert.equal(log[0].done, false);
    const after = ok("eval", "@progress").value;
    assert.equal(after.fingerprint, before.fingerprint, "a fix leaves the note history, XP, medals and path alone"); assert.equal(after.fixes, before.fixes + 1);
  });
  t("Fix this note: a finger that lands 20¢ off and slides in is a miss; with the setting at 2, two clean tries fill a set", () => {
    ok("audio", "stop");
    const side = W.target.averageCents > 0 ? 1 : -1, m = W.target.midi;
    const passage = [{ midi: m, path: [[0, 20 * side], [100, 20 * side], [180, 0]], sec: 0.8 }, { rest: 0.6 }, { midi: m, cents: 2, sec: 0.8 }, { rest: 0.6 }, { midi: m, cents: -1, sec: 0.8 }, { rest: 0.6 }];
    ok("audio", "play", "--passage", JSON.stringify(passage), "--lead-in", "1.2");
    ok("click", "#fixNoteBtn");
    ok("wait", "--for", 'fix && fix.phase === "break"', "--timeout", "30");
    const f = ok("eval", "@fix").value;
    assert.deepEqual([f.kind, f.cleanInARow, f.tries, f.clean, f.misses, f.sets, f.breakWhy], ["note", 2, 3, 2, 1, 1, "set"]);
    assert.ok(!f.reps[0].ok && Math.abs(f.reps[0].c - 20 * side) <= 6 && Math.abs(f.reps[0].s) >= 15, JSON.stringify(f.reps[0]));
    assert.deepEqual(ok("read", "#fixPanel .fxsets > span", "--all").texts.length, 2);
    ok("press", "Escape");
    assert.equal(ok("eval", "@fix").value, null);
    assert.equal(ok("eval", "@fixes").value.length, 2);
  });
  t("a link in the app's Sources list does not take the session to that site", () => {
    const at = ok("status").page;
    ok("click", 'text="Why it works"');
    const href = ok("read", '.refs a[href^="http"], a[href^="http"]', "--attr", "href").text;
    assert.match(href, /^https:\/\//);
    const c = ok("click", `a[href="${href}"]`);
    assert.equal(c.blocked.length, 1); assert.ok(c.blocked[0].startsWith(`GET ${href}: `), c.blocked[0]);
    const st = ok("status");
    assert.equal(st.page, at); assert.equal(st.inApp, true); assert.equal(st.blocked, 1);
    ok("click", 'text="Practice"');
    assert.equal(ok("eval", "@watch").value.shown, true, "the session goes on in the app");
  });
  t("a screenshot and a short video of the Watch line come back; the page threw nothing", () => {
    ok("record", "start", "--max-seconds", "20");
    ok("caption", "The Watch line");
    ok("scroll", "#watchOut", "--block", "center");
    const shot = ok("screenshot", "--selector", "#watchOut");
    assert.ok(shot.width > 500 && shot.bytes > 5000);
    const vid = ok("record", "stop");
    assert.equal(vid.width, 720); assert.equal(vid.height, 1280); assert.ok(vid.seconds > 0.3);
    assert.equal(ok("status").pageErrors, 0);
    assert.deepEqual(ok("console", "--errors").messages, []);
    assert.deepEqual(ok("stop").stopped, ["default"]);
  });
  console.log(`${n} passed`);
} finally {
  spawnSync(process.execPath, [CLI, "stop", "--all"], { env, timeout: 60000 });
  fs.rmSync(tmp, { recursive: true, force: true });
}
