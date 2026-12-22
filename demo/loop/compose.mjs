// The README's clip, step 2 of 2: put the filmed app and Claude's session side by side.
//
//   node demo/loop/compose.mjs [--still <seconds>]      reads demo/out/loop/ (capture.mjs) → docs/media/loop.gif, demo/out/loop/loop.mp4
//
// The app is filmed footage, played faster. Claude's side shows the tool calls and sentences of agent-round.json, word for
// word, with the waiting cut. Every picture is drawn at a set time, so the same footage gives the same clip.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../runner/browser.mjs";
import { ffmpeg } from "../runner/media.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "demo/out/loop"), GIF = path.join(ROOT, "docs/media/loop.gif");
const { clips, texts, drill } = JSON.parse(fs.readFileSync(path.join(OUT, "capture.json"), "utf8"));
const round = JSON.parse(fs.readFileSync(path.join(HERE, "agent-round.json"), "utf8"));
const FPS = 12, W = 1200, H = 680;

// What is said comes from the session and from the app's results, never from here
const answer = round.steps.findLast((s) => s.text).text;
const [habit] = answer.match(/^.*?[.!?](?=\s)/s) || [answer];
const calls = round.steps.filter((s) => s.tool).map((s) => s.tool), reads = calls.slice(0, calls.lastIndexOf("add_drills")).filter((c) => c !== "get_formats");
const moved = texts.after.match(/(\S+) went from (\d+)¢ (sharp|flat) to (\d+)¢ (sharp|flat)/);
if (!moved) throw new Error("The app's last results name no note that got closer, so there is nothing to show at the end:\n" + texts.after.slice(0, 400));
const [, note, was, wasDir, now, nowDir] = moved;

// The edit: which footage is on the phone from `at`, from which second of it, how fast
const m = (c, k) => clips[c].marks[k];
const T = { ask: 1.7, reads: 2.0, habit: 2.7, drill: 4.0, arrives: 5.4, play: 7.4, again: 9.4, result: 11.6, end: 15.5 };
const CUTS = [
  { at: 0, clip: "before", from: m("before", "results") - 5.4, speed: 3.2 },
  { at: T.arrives, clip: "arrives", from: 0.1, speed: 1 },
  { at: T.play, clip: "drill", from: 0.6, speed: (m("drill", "results") - 0.7) / (T.again - T.play) },
  { at: T.again, clip: "after", from: 0.9, speed: (m("after", "results") - 0.9) / (T.result - T.again) },
];
const footage = (t) => {
  const c = CUTS.findLast((c) => c.at <= t), s = c.from + (t - c.at) * c.speed;
  return (clips[c.clip].frames.findLast((f) => f.t <= s) || clips[c.clip].frames[0]).file;
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const pretty = (n) => n.replace("#", "♯").replace(/b(?=\d)/, "♭").replace(/\d/, "");
const HTML = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0 }
body { width: ${W}px; height: ${H}px; background: #f3ede4; color: #2a211b; font: 20px/1.4 Inter, system-ui, "DejaVu Sans", sans-serif; overflow: hidden }
#steps { position: absolute; left: 412px; right: 36px; top: 26px; display: flex; gap: 10px }
#steps div { flex: 1; padding: 11px 14px; border-radius: 12px; background: #e8dfd2; color: #8a7b6c; font-weight: 700; font-size: 19px; line-height: 1.25 }
#steps .on { background: #b9601b; color: #fff }
#phone { position: absolute; left: 36px; top: 26px; width: 340px; height: 618px; border-radius: 26px; overflow: hidden; border: 6px solid #2a211b; background: #fff }
#phone img { width: 328px; display: block }
#pane { position: absolute; left: 412px; right: 36px; top: 106px; height: 538px; background: #fffdf9; border: 1px solid #ddd0bf; border-radius: 18px; padding: 22px 26px }
.a { opacity: 0 }
#hook { position: absolute; left: 44px; right: 44px; top: 120px; font-size: 46px; line-height: 1.22; font-weight: 800; letter-spacing: -1px }
#hook span { color: #a19080 }
#synced { margin-top: 14px; font-size: 18px; color: #6b5d50 }
#ask { margin-left: auto; width: fit-content; max-width: 560px; background: #efe6d9; border-radius: 16px 16px 4px 16px; padding: 10px 16px; font-size: 19px }
#who { font-weight: 700; color: #b9601b; margin-top: 12px; font-size: 17px }
.call { font: 17px/1.5 "JetBrains Mono", "DejaVu Sans Mono", monospace; color: #6b5d50 }
.call b { color: #2f8f5b }
#habit { font-size: 27px; line-height: 1.3; font-weight: 700; margin-top: 12px }
#card { margin-top: 16px; border: 2px solid #b9601b; border-radius: 14px; padding: 13px 16px }
#card h3 { font-size: 20px; margin-bottom: 9px }
#card i { font-style: normal; display: inline-block; min-width: 46px; text-align: center; padding: 5px 7px; margin-right: 6px; border-radius: 8px; background: #efe6d9; font-weight: 700; font-size: 18px }
#card i.t { background: #b9601b; color: #fff }
#proof { position: absolute; inset: 0; background: #fffdf9; border-radius: 18px; padding: 34px 40px; text-align: center }
#proof p { font-size: 24px; font-weight: 700 }
#nums { font-size: 112px; font-weight: 800; line-height: 1.15; margin: 16px 0 2px; letter-spacing: -3px }
#nums .r { color: #cf3f2e } #nums .g { color: #23935a } #nums span { color: #b7a998; font-weight: 400 }
#cost { display: flex; gap: 16px; margin-top: 30px }
#cost div { flex: 1; background: #f3ede4; border-radius: 14px; padding: 15px 12px; font-size: 18px; line-height: 1.35 }
#cost b { display: block; font-size: 30px }
</style>
<div id="phone"><img id="shot"></div>
<div id="steps"><div>1 · The app hears every note</div><div>2 · Claude finds the habit, writes a drill</div><div>3 · The app checks it worked</div></div>
<div id="pane">
  <div id="hook"><span>A tuner tells you one note is sharp.</span><br>This finds the habit behind it.</div>
  <div id="ask" class="a">${esc(round.prompt)}</div>
  <div id="who" class="a">Claude</div>
  ${reads.map((c) => `<div class="call a"><b>✓</b> ${esc(c)}</div>`).join("")}
  <div id="habit" class="a">${esc(habit)}</div>
  <div class="call a" id="add" style="margin-top:14px"><b>✓</b> add_drills</div>
  <div id="card" class="a" style="margin-top:6px"><h3>${esc(drill.title.replace(/([A-G])#/g, "$1♯"))}</h3>${drill.notes.filter((n) => n.note).map((n) => `<i class="${+n.finger === 2 ? "t" : ""}">${pretty(n.note)}</i>`).join("")}</div>
  <div id="synced" class="a">← Checked by the app’s own import rules, then synced to the phone</div>
  <div id="proof" class="a"><p>Same scale, after the drill: ${esc(note.replace(/\d/, ""))}</p>
    <div id="nums"><b class="r">${was}¢</b> <span>→</span> <b class="g">${now}¢</b></div><p style="color:#6b5d50;font-weight:400">${wasDir === nowDir ? wasDir : `${wasDir}, then ${nowDir}`} · measured by the app, not by Claude</p>
    <div id="cost"><div><b>$0</b>to score and coach every run: plain code, no model</div><div><b>~$${round.listPriceUSD.toFixed(2)}</b>for this Claude round at API prices, ${Math.round(round.seconds)} s</div></div></div>
</div>
<script>
const T = ${JSON.stringify(T)}, $ = (s) => document.querySelector(s), ease = (x) => { x = Math.max(0, Math.min(1, x)); return 1 - (1 - x) ** 3; };
const show = (el, t, at) => { const k = ease((t - at) / 0.3); el.style.opacity = k; el.style.transform = "translateY(" + (1 - k) * 12 + "px)"; };
window.draw = async (t, src) => {
  const img = $("#shot"); if (!img.src.endsWith(src)) { img.src = src; await img.decode(); }
  const step = t < T.reads ? 0 : t < T.again ? 1 : 2;
  document.querySelectorAll("#steps div").forEach((d, i) => d.classList.toggle("on", i === step));
  $("#hook").style.opacity = 1 - ease((t - T.ask + 0.3) / 0.25); show($("#ask"), t, T.ask); show($("#synced"), t, T.arrives + 0.4); show($("#who"), t, T.reads);
  document.querySelectorAll(".call:not(#add)").forEach((c, i) => show(c, t, T.reads + 0.1 + i * 0.35));
  show($("#habit"), t, T.habit); show($("#add"), t, T.drill); show($("#card"), t, T.drill + 0.25); show($("#proof"), t, T.result);
};
</script>`;

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const stage = path.join(OUT, "stage.html"), shots = path.join(OUT, "frames");
  fs.writeFileSync(stage, HTML);
  await page.goto(`file://${stage}`);
  await page.evaluate(() => document.fonts.ready);
  const still = process.argv.indexOf("--still");
  if (still > 0) {
    for (const t of process.argv.slice(still + 1).map(Number)) { await page.evaluate(([t, s]) => draw(t, s), [t, footage(t)]); await page.screenshot({ path: path.join(OUT, `still-${t}.png`) }); }
  } else {
    fs.rmSync(shots, { recursive: true, force: true });
    fs.mkdirSync(shots);
    for (let i = 0; i < T.end * FPS; i++) { const t = i / FPS; await page.evaluate(([t, s]) => draw(t, s), [t, footage(t)]); await page.screenshot({ path: path.join(shots, `${String(i).padStart(4, "0")}.png`) }); }
    const input = ["-y", "-framerate", String(FPS), "-i", path.join(shots, "%04d.png")];
    ffmpeg([...input, "-vf", "format=yuv420p", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", path.join(OUT, "loop.mp4")]);
    ffmpeg([...input, "-vf", "scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", GIF]);
    console.log(`${path.relative(ROOT, GIF)}: ${T.end} s, ${(fs.statSync(GIF).size / 1e6).toFixed(1)} MB`);
  }
} finally { await browser.close(); }
