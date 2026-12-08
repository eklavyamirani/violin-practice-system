// The verification tool's subcommands: their arguments, options and help text, in one table that the command
// (verify.mjs), the session process (verify-session.mjs) and the tests all read. App-agnostic. The design is
// demo/VERIFY.md.
export const TOOL = "node demo/runner/verify.mjs";

/** An error a caller can act on: what went wrong (`message`), a stable `code`, and what to do next (`next`). */
export class VerifyError extends Error {
  constructor(code, message, next) { super(message); this.code = code; this.next = next || null; }
}
// Exit status of the command: 0 done, 1 the action failed, 2 the command line was wrong, 3 there is no
// session to talk to or the machine is not set up
export const EXIT = { usage: 2, "no-session": 3, environment: 3 };
export const exitCode = (code) => EXIT[code] || 1;

const S = "string", N = "number", B = "boolean";
// Options every subcommand takes
export const GLOBAL = {
  session: { type: S, value: "name", about: 'Which session (default "default", or $VERIFY_SESSION). One session is one browser page.' },
  json: { type: B, about: "Print one JSON object on one line instead of words: { ok, command, session, t, ... }." },
  timeout: { type: N, value: "seconds", about: "Give up after this long (each subcommand's help says its default)." },
  help: { type: B, about: "Show this help." },
};

export const GROUPS = [
  ["Session", ["start", "stop", "status", "doctor", "clean"]],
  ["Drive", ["goto", "reset", "click", "type", "press", "select", "scroll", "wait"]],
  ["Read", ["read", "eval", "probes", "watch start", "watch read", "watch stop", "console"]],
  ["Microphone", ["audio play", "audio stop"]],
  ["Proof", ["screenshot", "record start", "record stop", "caption"]],
];

export const COMMANDS = {
  start: {
    summary: "Start the app with its sample data in a browser page, and keep both running.",
    about: "Starts the app through its demo kit (demo/kit), opens it in a headless browser page with the kit's sample data loaded, and leaves both running in a background process that the other subcommands talk to. " +
      "The session stops itself after --max-minutes, so nothing is left running if you forget to stop it.",
    options: {
      kit: { type: S, value: "dir", about: "The app's demo kit (default demo/kit)." },
      query: { type: S, value: "query", about: 'Added to the app URL, e.g. "?sim".' },
      viewport: { type: S, value: "WxH", about: "Page size in CSS pixels (default: the kit's, a phone)." },
      "max-minutes": { type: N, value: "n", about: "The session stops itself after this long (default 20, at most 120)." },
      headed: { type: B, about: "Show the browser window." },
      "no-mic": { type: B, about: "Leave the page's microphone alone (no scripted audio in this session)." },
      "no-steady-frames": { type: B, about: "Leave the page's animation frames to the browser (default: a 16 ms timer, so a recording does not slow a page that listens on animation frames)." },
    },
    timeout: 90,
    out: "url, app, viewport, pid, stopsAt (UTC), log",
    examples: ["start", "start --session before --max-minutes 10"],
  },
  stop: {
    summary: "Stop the session: the page, the browser and the app.",
    about: "Stops everything `start` started. A recording still running is finished and saved first. Stopping a session that is not running is not an error.",
    options: { all: { type: B, about: "Stop every session of this checkout." } },
    timeout: 30,
    out: "stopped (names)",
    examples: ["stop", "stop --all"],
  },
  status: {
    summary: "What the session is doing: page, microphone, recording, time left.",
    about: "Without a running session it says so and exits with status 3.",
    options: {},
    out: "url, page, inApp, title, minutesLeft, mic { open, playing, queued }, recording, watches, pageErrors (uncaught), consoleErrors, blocked (how many navigations)",
    examples: ["status", "status --json"],
  },
  doctor: {
    summary: "Check that this machine can run the tool; say what is missing and how to fix it.",
    about: "Checks Node, the installed packages, the browser, the screen capture, ffmpeg, the kit, the app with its sample data, the scripted microphone and leftover sessions. Needs no session and leaves nothing running. Exit status 1 if a check fails.",
    options: { quick: { type: B, about: "Skip the checks that start a browser (about 15 seconds)." }, kit: { type: S, value: "dir", about: "The app's demo kit (default demo/kit)." } },
    timeout: 120,
    out: "checks [{ name, status: ok | warn | fail, detail, fix }]",
    examples: ["doctor", "doctor --quick --json"],
  },
  clean: {
    summary: "Delete what stopped sessions left: working files, and with --outputs their screenshots and videos.",
    about: "Deletes the working files (logs, generated audio, captured frames) of sessions that are not running. Running sessions are never touched. --dry-run lists what would go and deletes nothing.",
    options: { "dry-run": { type: B, about: "List what would be deleted; delete nothing." }, outputs: { type: B, about: "Also delete those sessions' screenshots and videos (demo/out/verify)." } },
    out: "deleted | wouldDelete [{ path, bytes }], kept [{ path, why }]",
    examples: ["clean --dry-run", "clean --outputs"],
  },

  goto: {
    summary: "Open a page of the app.",
    about: "The address is a path of the app in this session (/index.html?sim). An address on another host is refused: the tool only drives the app it started.",
    args: [{ name: "path", about: "A path of the app, with or without a query." }],
    options: {},
    timeout: 20,
    out: "page",
    examples: ['goto "/index.html?sim"'],
  },
  reset: {
    summary: "Load the sample data again and open the app as `start` did.",
    about: "Everything the page changed in the app's stored data is replaced by the kit's sample data. Queued audio and watches of the old page are gone.",
    options: { query: { type: S, value: "query", about: "Added to the app URL (default: what `start` used)." } },
    timeout: 30,
    out: "page",
    examples: ["reset"],
  },
  click: {
    summary: "Click an element.",
    about: 'The selector is a CSS selector, or any Playwright selector: text="Start", role=button[name="Stop"]. The first match is used; it is scrolled into view first. While recording, a ring shows where the click lands. ' +
      "A click on a link to another site does not leave the app: the navigation is stopped and reported as `blocked`.",
    args: [{ name: "selector" }],
    options: { ring: { type: B, about: "Show the click ring even when not recording." }, "no-ring": { type: B, about: "Never show the ring." },
      times: { type: N, value: "n", about: "Click this many times (default 1)." } },
    out: "selector, text (of the element), matches (how many elements matched), blocked (navigations to another site it set off, if any)",
    examples: ['click "#startBtn"', "click 'role=button[name=\"One fewer clean try in a row\"]' --times 2"],
  },
  type: {
    summary: "Type text into a field (replacing what is there).",
    about: "Fills an input, a textarea or an editable element. --keys types key by key instead, for pages that react to each key; --append keeps what is there.",
    args: [{ name: "selector" }, { name: "text" }],
    options: { keys: { type: B, about: "Type key by key." }, append: { type: B, about: "Keep the field's text and type after it." } },
    out: "selector, value (the field's value afterwards)",
    examples: ['type "#noteText" "Keep the second finger low"'],
  },
  press: {
    summary: "Press a key, or a combination.",
    about: "Key names are Playwright's: Enter, Escape, ArrowLeft, a, Shift+Tab, Control+a. With --selector the element is focused first.",
    args: [{ name: "key" }],
    options: { selector: { type: S, value: "selector", about: "Focus this element first." } },
    out: "key",
    examples: ["press Escape", 'press Enter --selector "#search"'],
  },
  select: {
    summary: "Choose an option of a <select>.",
    about: "The option is matched by its value, then by its label.",
    args: [{ name: "selector" }, { name: "option" }],
    options: {},
    out: "selector, value",
    examples: ['select "#key" "G"'],
  },
  scroll: {
    summary: "Scroll an element into view.",
    args: [{ name: "selector" }],
    about: "A page with a bar that stays at the top hides what is scrolled under it: --offset leaves that many pixels above the element.",
    options: { block: { type: S, value: "where", about: "start (default), center or end of the screen." },
      offset: { type: N, value: "px", about: "Leave this many CSS pixels above the element (with --block start)." } },
    out: "selector, scrollY",
    examples: ['scroll "#fixPanel" --block center', 'scroll "#fixPanel" --offset 200'],
  },
  wait: {
    summary: "Wait for something on the page, or for a while.",
    about: "Exactly one of --for, --selector, --text or --ms. Fails with code \"timeout\" (exit status 1) if it does not happen in time, and says what the page showed instead.",
    options: {
      for: { type: S, value: "expression", about: "Until this JavaScript expression, or @probe, is truthy in the page." },
      selector: { type: S, value: "selector", about: "Until this element is visible (or see --state)." },
      state: { type: S, value: "state", about: "With --selector: visible (default), hidden, attached or detached." },
      text: { type: S, value: "text", about: "Until this text is visible anywhere on the page." },
      ms: { type: N, value: "n", about: "Just this many milliseconds." },
    },
    timeout: 15,
    out: "waited (seconds), value (with --for)",
    examples: ['wait --selector "#results"', "wait --for 'fix && fix.phase === \"done\"' --timeout 60", "wait --ms 500"],
  },

  read: {
    summary: "Read the text on screen: the whole page or one element.",
    about: "Prints the visible text (innerText) of the first element that matches; without a selector, of the whole page. Hidden elements read as empty and are reported as not visible.",
    args: [{ name: "selector", optional: true }],
    options: { all: { type: B, about: "Every element that matches, not just the first." }, attr: { type: S, value: "name", about: "An attribute's value instead of the text." },
      html: { type: B, about: "The element's HTML instead of its text." } },
    out: "text, visible, matches (or texts [] with --all)",
    examples: ['read "#watchOut"', 'read ".chip" --all --json'],
  },
  eval: {
    summary: "Evaluate a JavaScript expression in the page, or one of the kit's named probes, and print the result.",
    about: "The result must be JSON (objects, arrays, numbers, text). @name runs a probe the kit defines (`probes` lists them), so a check does not have to know the app's internals. A promise is awaited.",
    args: [{ name: "expression", about: "JavaScript, or @probe." }],
    options: {},
    out: "value",
    examples: ["eval 'document.title'", "eval @fix", "eval 'DB.settings.fixSet'"],
  },
  probes: {
    summary: "List the kit's named probes: what `eval @name` and `watch start @name` can read.",
    options: {},
    out: "probes [{ name, about }]",
    examples: ["probes"],
  },
  "watch start": {
    summary: "Start reading an expression on every animation frame.",
    about: "Evaluates the expression (or @probe) on each animation frame of the page and keeps every change with the time and for how many frames it lasted, so nothing between two commands is missed. Read it with `watch read`, end it with `watch stop`. A watch ends when the page is reloaded.",
    args: [{ name: "expression", about: "JavaScript, or @probe." }],
    options: { name: { type: S, value: "name", about: 'To run several at once (default "watch").' },
      when: { type: S, value: "expression", about: "Only keep frames where this is truthy." } },
    out: "name",
    examples: ["watch start @screen", "watch start 'fix && fix.phase' --name phase"],
  },
  "watch read": {
    summary: "What a watch has seen so far (it keeps running).",
    options: { name: { type: S, value: "name", about: 'Which watch (default "watch").' } },
    out: "rows [{ t, frames, value }], frames, dropped",
    examples: ["watch read --json"],
  },
  "watch stop": {
    summary: "End a watch and print what it saw.",
    options: { name: { type: S, value: "name", about: 'Which watch (default "watch").' } },
    out: "rows [{ t, frames, value }], frames, dropped",
    examples: ["watch stop --json", "watch stop --name phase"],
  },
  console: {
    summary: "The page's errors, console messages and failed requests since the session started, and what the session blocked.",
    about: "Type \"blocked\" is a navigation to another site that the session stopped (the page stays in the app); \"external\" is the first request the app itself made to another host, which is let through.",
    options: { errors: { type: B, about: "Only uncaught errors (pageerror) and console.error." }, clear: { type: B, about: "Forget them after printing." } },
    out: "messages [{ t, type: pageerror | error | warning | log | http | dialog | blocked | external, text }]",
    examples: ["console --errors"],
  },

  "audio play": {
    summary: "Play scripted audio into the page's microphone.",
    about: "The page gets the audio as if from a microphone (its own code is unchanged). If the page has the microphone open, it starts now; otherwise it is queued and starts the moment the page opens the microphone. " +
      "--file plays a WAV file. --notes and --passage are made into audio by the kit, when it has scripted audio (see the kit's notation below). The command returns as soon as the audio has started or is queued; --wait returns when it has finished.",
    options: {
      file: { type: S, value: "wav", about: "A WAV file to play." },
      notes: { type: S, value: "text", about: "Notes in the kit's notation." },
      passage: { type: S, value: "json", about: "A passage as JSON in the kit's format, or @file to read it from a file." },
      "lead-in": { type: N, value: "seconds", about: "Silence before the first note (default 0.3)." },
      wait: { type: B, about: "Return when the audio has finished playing (it must not be queued)." },
    },
    timeout: 20,
    out: "id, queued, seconds, startsAt | queued, timeline [{ t, seconds, label }]",
    examples: ['audio play --notes "E4:1.6 F#4+2:2 r:0.6"', "audio play --file demo/out/verify/tone.wav --wait"],
    kitHelp: true,
  },
  "audio stop": {
    summary: "Stop the scripted audio that is playing or queued.",
    options: {},
    out: "stopped (how many)",
    examples: ["audio stop"],
  },

  screenshot: {
    summary: "Save a picture of the page as it is now.",
    about: "A PNG of what is on screen; --selector for one element, --full-page for the whole scrolling page.",
    options: { out: { type: S, value: "file", about: "Where to save it (default demo/out/verify/<session>/shot-<n>.png)." },
      selector: { type: S, value: "selector", about: "Only this element." }, "full-page": { type: B, about: "The whole page, not only what is on screen." } },
    out: "file, width, height, bytes",
    examples: ["screenshot", 'screenshot --selector "#fixPanel" --out fix-panel.png'],
  },
  "record start": {
    summary: "Start recording a video of the page.",
    about: "Recording starts on the page as it is, in the middle of whatever it is doing; nothing is reloaded. It ends with `record stop`, or by itself after --max-seconds.",
    options: { "max-seconds": { type: N, value: "n", about: "Stop by itself after this long (default 120, at most 600)." } },
    out: "recording, maxSeconds",
    examples: ["record start", "record start --max-seconds 45"],
  },
  "record stop": {
    summary: "End the recording and save it as an mp4.",
    about: "Saves an H.264 mp4 that plays in a browser and on a phone. The scripted audio that was played during the recording is on its sound track, so you hear what the app heard. Next to it, <file>.json lists what was done during the recording, with times.",
    options: { out: { type: S, value: "file", about: "Where to save it (default demo/out/verify/<session>/video-<n>.mp4)." },
      "no-audio": { type: B, about: "Leave the scripted audio out of the video." } },
    timeout: 180,
    out: "file, report, seconds, width, height, frames, bytes, audioClips",
    examples: ["record stop --out demo/out/verify/fix-held.mp4"],
  },
  caption: {
    summary: "Show a line of text over the page (it is in screenshots and recordings), or remove it.",
    about: "The caption stays, also after a reload, until it is changed or cleared. It lies over the bottom of the page; --at top puts it over the top instead, when the bottom is what the recording is about.",
    args: [{ name: "text", optional: true }],
    options: { clear: { type: B, about: "Remove the caption." }, at: { type: S, value: "where", about: "bottom (default) or top of the page." } },
    out: "caption, at",
    examples: ['caption "Clean tries in a row: 3 → 2"', 'caption "The Watch line" --at top', "caption --clear"],
  },
};
export const NAMES = Object.keys(COMMANDS);

/**
 * Parse a command line (after `verify.mjs`) into { name, args: { ...positional }, options, global }.
 * Throws VerifyError("usage") with what to type instead.
 */
export function parse(argv) {
  const globalOpts = {};
  const words = [];
  const rest = [...argv];
  // The subcommand is the first one or two words that are not options
  let name = null;
  const valued = new Set([...Object.entries(GLOBAL), ...Object.values(COMMANDS).flatMap((c) => Object.entries(c.options || {}))].filter(([, d]) => d.type !== B).map(([k]) => k));
  const head = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1].startsWith("--") && valued.has(rest[i - 1].slice(2))));
  if (head.length >= 2 && COMMANDS[`${head[0]} ${head[1]}`]) name = `${head[0]} ${head[1]}`;
  else if (head.length && COMMANDS[head[0]]) name = head[0];
  if (!name) {
    if (!head.length || head[0] === "help") {
      const about = head.slice(1).join(" ");
      if (about && !COMMANDS[about]) throw new VerifyError("usage", `There is no subcommand "${about}".`, `Run ${TOOL} --help for the list.`);
      return { name: about || null, help: true, args: {}, options: {}, global: { json: rest.includes("--json") } };
    }
    const near = NAMES.filter((n) => n.split(" ")[0] === head[0]);
    throw new VerifyError("usage", `There is no subcommand "${head.slice(0, near.length ? 2 : 1).join(" ")}".`,
      near.length ? `Did you mean: ${near.join(", ")}? Run ${TOOL} --help for the list.` : `Run ${TOOL} --help for the list.`);
  }
  const spec = COMMANDS[name];
  let skip = name.split(" ").length;
  const options = {};
  const hint = `Run ${TOOL} ${name} --help.`;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--") || a === "--") { if (skip > 0 && a === name.split(" ")[name.split(" ").length - skip]) skip--; else words.push(a); continue; }
    const eq = a.indexOf("="), key = a.slice(2, eq < 0 ? undefined : eq);
    const def = (spec.options || {})[key] || GLOBAL[key];
    if (!def) throw new VerifyError("usage", `"${name}" has no option --${key}.`, hint);
    let value = true;
    if (def.type !== B) {
      value = eq >= 0 ? a.slice(eq + 1) : rest[++i];
      if (value === undefined) throw new VerifyError("usage", `--${key} needs a value (${def.value}).`, hint);
      if (def.type === N) { const n = Number(value); if (!Number.isFinite(n)) throw new VerifyError("usage", `--${key} needs a number, got "${value}".`, hint); value = n; }
    } else if (eq >= 0) throw new VerifyError("usage", `--${key} takes no value.`, hint);
    ((spec.options || {})[key] ? options : globalOpts)[key] = value;
  }
  const args = {};
  const defs = spec.args || [];
  if (words.length > defs.length) throw new VerifyError("usage", `"${name}" takes ${defs.length ? `${defs.length} argument${defs.length > 1 ? "s" : ""} (${defs.map((d) => d.name).join(", ")})` : "no arguments"}, got ${words.length}: ${words.map((w) => JSON.stringify(w)).join(" ")}.`,
    `Quote an argument that has spaces. ${hint}`);
  defs.forEach((d, i) => {
    if (words[i] === undefined) { if (!d.optional && !globalOpts.help) throw new VerifyError("usage", `"${name}" needs <${d.name}>.`, hint); }
    else args[d.name] = words[i];
  });
  return { name, help: !!globalOpts.help, args, options, global: globalOpts };
}

const wrap = (text, indent, width = 100) => {
  const out = []; let line = "";
  for (const w of String(text).split(/\s+/)) { if (line && (indent + line + " " + w).length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; }
  if (line) out.push(line);
  return out.map((l) => indent + l).join("\n");
};
const optLine = (k, d) => `  --${k}${d.type === B ? "" : ` <${d.value}>`}`;

/** Help for the whole tool, or for one subcommand. `kitHelp` is the kit's own text (its audio notation). */
export function help(name, { kitHelp = "" } = {}) {
  if (!name) {
    const pad = Math.max(...NAMES.map((n) => n.length)) + 2;
    return [
      `Usage: ${TOOL} <subcommand> [arguments] [options]`,
      "",
      wrap("Drives the app in this checkout and brings back proof: start it with sample data, click and type, play scripted audio into its microphone, read the screen, take a screenshot, record a video. One subcommand per action; a background session keeps the page between them. It only ever drives the app it started here.", ""),
      "",
      ...GROUPS.flatMap(([title, names]) => [`${title}:`, ...names.map((n) => `  ${n.padEnd(pad)}${COMMANDS[n].summary}`), ""]),
      "Options for every subcommand:",
      ...Object.entries(GLOBAL).map(([k, d]) => `${optLine(k, d).padEnd(24)}${d.about}`),
      "",
      "Exit status: 0 done · 1 the action failed · 2 the command line was wrong · 3 no session, or the machine is not set up.",
      `An error says what to do next (in words on stderr; with --json as { ok: false, error: { code, message, next } } on stdout).`,
      `Each subcommand has its own help: ${TOOL} <subcommand> --help. The design and a worked example: demo/VERIFY.md.`,
    ].join("\n");
  }
  const c = COMMANDS[name];
  const args = (c.args || []).map((a) => (a.optional ? `[${a.name}]` : `<${a.name}>`)).join(" ");
  const lines = [`Usage: ${TOOL} ${name}${args ? " " + args : ""} [options]`, "", wrap(c.summary, "")];
  if (c.about) lines.push("", wrap(c.about, ""));
  const described = (c.args || []).filter((a) => a.about);
  if (described.length) lines.push("", "Arguments:", ...described.map((a) => `  ${`<${a.name}>`.padEnd(22)}${a.about}`));
  const opts = Object.entries(c.options || {});
  lines.push("", "Options:", ...[...opts, ...Object.entries(GLOBAL)].map(([k, d]) => `${optLine(k, d).padEnd(26)}${d.about}${k === "timeout" ? ` Default here: ${c.timeout || 10}.` : ""}`));
  if (c.out) lines.push("", `Output (--json adds ok, command, session and t, the seconds since the session started):`, `  ${c.out}`);
  if (c.examples) lines.push("", "Examples:", ...c.examples.map((e) => `  ${TOOL} ${e}`));
  if (c.kitHelp && kitHelp) lines.push("", kitHelp.trimEnd());
  return lines.join("\n");
}
