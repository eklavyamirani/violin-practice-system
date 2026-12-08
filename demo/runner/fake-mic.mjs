// Scripted microphone input for a recorded walkthrough. Two ways, chosen per walkthrough (a third, for a
// page that is driven step by step, is attachLive below):
//
// "inject" (default): an init script answers the page's getUserMedia({ audio }) with a MediaStream that
//   plays the scripted WAV from its first sample, through Web Audio. It starts exactly when the app opens
//   the mic, works headless, and needs no browser flags. The app's own code is unchanged: it gets a
//   MediaStream as it would from a real microphone.
// "fake-device": Chromium's fake media flags (--use-file-for-fake-audio-capture). Closer to a real device,
//   but on macOS headless Chromium (Playwright 1.64, Chromium 156) audio getUserMedia never resolves, so it
//   is only useful headed or on Linux. Kept as an option; see demo/README.md.
import fs from "node:fs";

export const MIC_URL_PATH = "/__demo/mic.wav";
export const LIVE_URL_PATH = "/__demo/live-mic/";

export function chromiumArgs(mode, wavPath) {
  const base = ["--autoplay-policy=no-user-gesture-required"];
  if (mode !== "fake-device") return base;
  return [...base, "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wavPath}`];
}

/**
 * While a page is recorded, headless Chromium runs its animation frames only as fast as the screencast captures
 * them: about 20 a second in a loaded Linux container (node:24-bookworm, 2026-11-24), against 60 without video.
 * A page that analyses its microphone on animation frames then hears the scripted audio in coarse steps and
 * misses notes (the violin app needs 5 frames in 220 ms to call a pitch steady). This runs animation-frame
 * callbacks on a 16 ms timer instead, so the page keeps its usual pace while it is recorded. The page's code is
 * unchanged. The recorder adds it when a walkthrough has scripted audio.
 */
export function steadyFrames(context) {
  return context.addInitScript(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  });
}

/** Wire the scripted WAV into a Playwright context. */
export async function attach(context, mode, wavPath) {
  if (mode === "fake-device") { await context.grantPermissions(["microphone"]); return; }
  const body = fs.readFileSync(wavPath);
  await context.route(`**${MIC_URL_PATH}`, (route) => route.fulfill({ status: 200, contentType: "audio/wav", body }));
  await context.addInitScript(({ url }) => {
    const md = navigator.mediaDevices;
    if (!md) return;
    const real = md.getUserMedia.bind(md);
    md.getUserMedia = async (constraints) => {
      if (!constraints || !constraints.audio || constraints.video) return real(constraints);
      const ac = new AudioContext();
      const data = await (await fetch(url)).arrayBuffer();
      const buf = await ac.decodeAudioData(data);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const dest = ac.createMediaStreamDestination();
      src.connect(dest);
      await ac.resume();
      src.start();
      window.__demoMic = { startedAt: performance.now(), seconds: buf.duration };
      return dest.stream;
    };
  }, { url: MIC_URL_PATH });
}

/**
 * A microphone that can be played into at any time, for a page that is driven step by step (verify.mjs).
 * The page's getUserMedia({ audio }) is answered with a stream; clips are then played into every stream the
 * page still has open. A clip played before the page has opened the microphone is decoded and queued, and
 * starts from its first sample the moment the page opens it, as "inject" does. The app's code is unchanged.
 *
 * Returns { play(file) → { id, queued }, stop() → how many, state() → { open, opens, playing, queued } }.
 * onEvent gets { event: "opened" | "started" | "ended", id, wall (ms since the epoch), seconds }.
 */
export async function attachLive(context, { onEvent = () => {} } = {}) {
  const files = new Map();
  let next = 0;
  await context.route(`**${LIVE_URL_PATH}*`, (route) => {
    const file = files.get(new URL(route.request().url()).pathname.slice(LIVE_URL_PATH.length));
    return file ? route.fulfill({ status: 200, contentType: "audio/wav", body: fs.readFileSync(file) }) : route.fulfill({ status: 404, body: "no such clip" });
  });
  await context.exposeBinding("__demoMicEvent", (source, ev) => { onEvent(ev); });
  await context.addInitScript(({ base }) => {
    const md = navigator.mediaDevices;
    if (!md || window.__demoLiveMic) return;
    const real = md.getUserMedia.bind(md);
    const M = window.__demoLiveMic = { ac: null, outs: [], playing: new Map(), pending: [], opens: 0 };
    const tell = (ev) => { try { window.__demoMicEvent(ev); } catch (e) {} };
    const context = async () => { if (!M.ac) M.ac = new AudioContext(); if (M.ac.state !== "running") await M.ac.resume(); return M.ac; };
    const open = () => M.outs.filter((d) => d.stream.getAudioTracks().some((t) => t.readyState === "live"));
    const begin = ({ id, buf }) => {
      const src = M.ac.createBufferSource(), gain = M.ac.createGain();
      src.buffer = buf; src.connect(gain);
      for (const d of open()) gain.connect(d);
      M.playing.set(id, { src, gain });
      src.onended = () => { if (M.playing.delete(id)) tell({ event: "ended", id, wall: Date.now() }); };
      src.start();
      tell({ event: "started", id, wall: performance.timeOrigin + performance.now(), seconds: buf.duration });
    };
    M.state = () => ({ open: open().length > 0, opens: M.opens, playing: [...M.playing.keys()], queued: M.pending.map((p) => p.id) });
    M.play = async (id) => {
      const ac = await context();
      const buf = await ac.decodeAudioData(await (await fetch(base + id)).arrayBuffer());
      if (open().length) { begin({ id, buf }); return { id, queued: false, seconds: buf.duration }; }
      M.pending.push({ id, buf });
      return { id, queued: true, seconds: buf.duration };
    };
    M.stop = () => {
      const n = M.playing.size + M.pending.length;
      for (const [id, p] of [...M.playing]) { M.playing.delete(id); try { p.src.stop(); } catch (e) {} tell({ event: "ended", id, wall: Date.now(), stopped: true }); }
      M.pending.length = 0;
      return n;
    };
    md.getUserMedia = async (constraints) => {
      if (!constraints || !constraints.audio || constraints.video) return real(constraints);
      const ac = await context();
      const dest = ac.createMediaStreamDestination();
      M.outs.push(dest); M.opens++;
      for (const p of M.playing.values()) p.gain.connect(dest); // what is already playing is heard on the new stream too
      tell({ event: "opened", wall: Date.now() });
      for (const clip of M.pending.splice(0)) begin(clip);
      return dest.stream;
    };
  }, { base: LIVE_URL_PATH });
  const need = (page) => page.evaluate(() => !!window.__demoLiveMic);
  return {
    async play(page, file) {
      if (!(await need(page))) throw new Error("This page has no microphone to play into (it has no navigator.mediaDevices, or it is not served from localhost).");
      const id = `clip-${++next}.wav`;
      files.set(id, file);
      return page.evaluate((id) => window.__demoLiveMic.play(id), id);
    },
    stop: (page) => page.evaluate(() => (window.__demoLiveMic ? window.__demoLiveMic.stop() : 0)),
    state: (page) => page.evaluate(() => (window.__demoLiveMic ? window.__demoLiveMic.state() : null)),
  };
}
