// A video of a page that is already open, started and stopped at any moment (verify.mjs record start / stop).
//
// Playwright's own video is tied to a browser context: it starts when the context is made and ends when it is
// closed, so it cannot record a stretch in the middle of a session without reloading the page. This asks
// Chromium for its screencast instead (the same frames Playwright's video is made from), keeps each frame with
// its time, and has ffmpeg (media.mjs) make an H.264 mp4 at a constant 30 frames a second. It works the same
// with every Playwright version the runner accepts (browser.mjs). App-agnostic.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ffmpegPath, probe } from "./media.mjs";

export const FPS = 30, MAX_WIDTH = 720;

/** Start capturing `page`'s screencast into `dir` (JPEG frames). Resolves to { stop() → capture, frames() }. */
export async function capture(page, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  let writing = Promise.resolve();
  const onFrame = (f) => {
    const file = path.join(dir, `f${String(frames.length + 1).padStart(6, "0")}.jpg`);
    frames.push({ file, at: f.metadata.timestamp });
    writing = writing.then(() => fs.promises.writeFile(file, Buffer.from(f.data, "base64")));
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on("Page.screencastFrame", onFrame);
  const first = new Promise((yes, no) => { const timer = setTimeout(() => no(new Error("the browser sent no picture of the page in 10 s")), 10000); cdp.once("Page.screencastFrame", () => { clearTimeout(timer); yes(); }); });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 85 });
  await first;
  return {
    frames: () => frames.length,
    startedAt: () => frames[0].at,
    /** Stop capturing. Resolves to { frames: [{ file, at }], start, end } with times in seconds since the epoch. */
    async stop() {
      const end = Date.now() / 1000;
      await cdp.send("Page.stopScreencast").catch(() => {});
      cdp.off("Page.screencastFrame", onFrame);
      await writing;
      await cdp.detach().catch(() => {});
      return { frames, start: frames[0].at, end: Math.max(end, frames.at(-1).at + 1 / FPS) };
    },
  };
}

const run = (args) => new Promise((yes, no) => {
  const p = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => { err += d; });
  p.on("error", no);
  p.on("close", (code) => (code === 0 ? yes() : no(new Error(`ffmpeg failed (${code}): ${err.trim().split("\n").slice(-3).join(" | ")}`))));
});

/**
 * Make an mp4 from a capture. clips: [{ file, start, end, seconds }] are the audio clips to put on the sound track, with
 * times in seconds since the epoch (end: when the clip stopped, or null if it played to its end).
 * Resolves to { file, seconds, width, height, frames, bytes, audioClips }.
 */
export async function encode({ capture: cap, clips = [], out, workDir }) {
  const seconds = cap.end - cap.start;
  const list = path.join(workDir, "frames.txt");
  const q = (f) => `file '${f.replace(/'/g, "'\\''")}'`;
  const lines = [];
  cap.frames.forEach((f, i) => { const until = i + 1 < cap.frames.length ? cap.frames[i + 1].at : cap.end; lines.push(q(f.file), `duration ${Math.max(0.001, until - f.at).toFixed(4)}`); });
  lines.push(q(cap.frames.at(-1).file)); // the concat demuxer only honours the last duration if the file is named again
  fs.writeFileSync(list, lines.join("\n") + "\n");

  // Each clip is cut to the part that was heard while recording and placed at its moment in the video
  const heard = clips.map((c) => ({ ...c, from: Math.max(0, cap.start - c.start), at: Math.max(0, c.start - cap.start), until: c.end == null ? null : c.end - c.start }))
    .filter((c) => c.start < cap.end && (c.until == null || c.until > c.from) && (c.seconds == null || c.from < c.seconds - 0.01)); // (a clip that ended before the recording has nothing to add)
  const args = ["-f", "concat", "-safe", "0", "-i", list, ...heard.flatMap((c) => ["-i", c.file])];
  const filters = [`[0:v]fps=${FPS},scale='trunc(min(${MAX_WIDTH},iw)/2)*2':-2:flags=lanczos,format=yuv420p[v]`];
  heard.forEach((c, i) => filters.push(`[${i + 1}:a]atrim=start=${c.from.toFixed(3)}${c.until == null ? "" : `:end=${c.until.toFixed(3)}`},asetpts=PTS-STARTPTS,aresample=48000,adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`));
  if (heard.length) filters.push(`${heard.map((c, i) => `[a${i}]`).join("")}amix=inputs=${heard.length}:normalize=0,apad[a]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[v]", ...(heard.length ? ["-map", "[a]", "-c:a", "aac", "-b:a", "96k"] : []),
    "-t", seconds.toFixed(3), "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-movflags", "+faststart", out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await run(args);
  const info = probe(out), v = info.streams.find((s) => s.codec_type === "video");
  return { file: out, seconds: +(+info.format.duration).toFixed(2), width: v.width, height: v.height, frames: cap.frames.length, bytes: fs.statSync(out).size, audioClips: heard.length };
}
