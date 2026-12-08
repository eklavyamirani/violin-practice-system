# Verification tool: drive the app and bring back proof

`node demo/runner/verify.mjs <subcommand>` lets a coding session use the app the way a person would, one
step at a time, and come back with a screenshot or a short video of what happened. It is built on the demo
runner in this folder and, like it, is app-agnostic: everything it knows about violin comes from the demo kit
(`demo/kit`). The same tool is meant for workout (eklavyamirani/workout-app#70); "For another app" below says
what that takes.

It exists so that a pull request for a visible change can arrive with a recording of the changed behaviour,
made without writing a script for the occasion (#46).

**What it will not do.** It drives only the app it started itself, from this checkout, on a loopback port.
There is no option to point it at another address, and `goto` refuses one, so it cannot be aimed at a deployed
preview or at the public app (the owner's rule of 2026-11-19: automated checks run against the app in the
session). And scripted audio cannot show how a real violin in a real room behaves: a recording made with this
tool shows that the app does what the change says, not that it feels right to play.

## Setup

```bash
npm --prefix demo ci
node demo/runner/verify.mjs doctor
```

`doctor` checks Node, the installed packages, ffmpeg, the kit, the browser, the screen capture, the app with
its sample data and the scripted microphone, and for each thing that is missing says how to fix it. It needs
no session and leaves nothing running (about 15 seconds; `--quick` skips the checks that start a browser).

## The shape

```
verify.mjs <subcommand>  ──►  one session process (background)  ──►  the demo kit: the app with sample data
   prints the result            holds one browser page                 a headless Chromium page on it
   and exits                    stops itself after 20 minutes
```

`start` launches the session process; every other subcommand is a short command that asks the session to do
one thing to the page and prints what happened. The page keeps its state between commands, so a check is a
sequence of ordinary shell commands, and each one's output can decide the next.

## Subcommands

Each has `--help` with its options, its output fields and examples.

| | Subcommand | What it does |
|---|---|---|
| Session | `start` | Start the app with its sample data in a browser page, and keep both running. |
| | `stop` | Stop the page, the browser and the app (a running recording is saved first). |
| | `status` | What the session is doing: page, microphone, recording, time left. |
| | `doctor` | Check the machine; say what is missing and how to fix it. |
| | `clean` | Delete what stopped sessions left. `--dry-run` lists it and deletes nothing. |
| Drive | `goto <path>` | Open a page of the app (another host is refused). |
| | `reset` | Load the sample data again. |
| | `click <selector>` | Click an element (CSS, or `text="…"`, `role=button[name="…"]`). |
| | `type <selector> <text>` | Type into a field. |
| | `press <key>` | Press a key or a combination. |
| | `select <selector> <option>` | Choose an option of a `<select>`. |
| | `scroll <selector>` | Scroll an element into view. |
| | `wait` | Wait for an expression, an element, a text, or a time. |
| Read | `read [selector]` | The visible text of the page or of one element. |
| | `eval <expression>` | A JavaScript expression in the page, or a named probe (`@fix`). |
| | `probes` | The kit's named probes. |
| | `watch start / read / stop` | Read an expression on every animation frame; keeps each change with its time and how many frames it lasted. |
| | `console` | The page's errors, console messages and failed requests. |
| Microphone | `audio play` | Play scripted audio into the page's microphone: a WAV file, or notes in the kit's notation. |
| | `audio stop` | Stop it. |
| Proof | `screenshot` | A PNG of the page or of one element. |
| | `record start` / `record stop` | A video of the page from now until stop, as an mp4 with the scripted audio on its sound track. |
| | `caption <text>` | A line of text over the page, so a recording says what it shows. |

## A typical proof

Start, drive, play audio, record, stop:

```bash
V="node demo/runner/verify.mjs"
$V start                                              # the app with four weeks of made-up practice
$V eval 'selectEx("n:pattern:1:23@asc_desc")'         # a drill that has a Watch line (eval @drills lists them)
$V read "#watchOut"                                   # the Watch line's text, to quote in the pull request
$V record start
$V caption "Fix this progression: each note held well after it is accepted"
$V audio play --notes "3x(E4:1.6 F#4+2:2 r:0.7)" --lead-in 1.2   # queued: starts when the page opens the microphone
$V click "#fixMoveBtn"                                # opens the microphone and starts the fix
$V watch start @screen                                # what the card and the tuner say, every frame
$V wait --for 'fix && fix.phase === "break"' --timeout 30
$V eval @fix                                          # 3 tries, 3 clean, 0 misses
$V watch stop --json > screen.json                    # evidence that the card never left the sounding note
$V record stop --out demo/out/verify/fix-held.mp4
$V stop
```

(In zsh a variable holding a command is not split into words: use a function instead, `v() { node
demo/runner/verify.mjs "$@"; }`.)

`record stop` also writes `fix-held.json` next to the video: when it was recorded (UTC), with which browser,
every subcommand run during the recording with its time in the video, the notes that were played and when,
and any error the page threw.

## Output

- **Words by default, one JSON object with `--json`.** The JSON is one line on stdout:
  `{ "ok": true, "command": "click", "session": "default", "t": 12.41, ...fields }`. `t` is seconds since the
  session started, the same clock in every subcommand, in `watch` rows and in audio timelines, so results can
  be lined up. Each subcommand's `--help` lists its fields.
- **Errors say what to do next.** In words on stderr (`error: …` then `next: …`); with `--json` on stdout as
  `{ "ok": false, "command": …, "error": { "code", "message", "next" } }`. Codes are stable: `usage`,
  `no-session`, `session-exists`, `not-found`, `timeout`, `outside-app`, `page-threw`, `not-editable`, `no-audio`,
  `not-recording`, `already-recording`, `environment`, `failed`.
- **Exit status:** 0 done, 1 the action failed, 2 the command line was wrong, 3 there is no session or the
  machine is not set up.
- **Files.** Screenshots and videos go to `demo/out/verify/<session>/` unless `--out` says otherwise. The
  session's working files (its log, `actions.jsonl` with every subcommand it ran, generated audio) are in
  `demo/.cache/verify/<session>/`. Both folders are ignored by git. Times in files are UTC.

## Limits that are on purpose

- **A session stops itself** after `--max-minutes` (default 20, at most 120), and a recording after
  `--max-seconds` (default 120, at most 600), saving what it has. Nothing is left running if a session is
  forgotten or the calling session dies. `stop` is safe to run twice.
- **One page per session.** `--session <name>` (or `VERIFY_SESSION`) runs a second one beside it, for
  example on another worktree's checkout each; sessions never share a page or a port.
- **Deleting has a dry run.** `clean` only removes files of sessions that are not running, keeps screenshots
  and videos unless `--outputs` is given, and `--dry-run` shows the list first.

## How it works

| File | What it is | Shared with workout |
|---|---|---|
| `runner/verify.mjs` | The command: parses, starts and stops the session, `doctor`, `clean`, prints results. | yes |
| `runner/verify-commands.mjs` | The table of subcommands (arguments, options, help), the parser, the error type. | yes |
| `runner/verify-session.mjs` | The session process: kit, browser, page, and one handler per subcommand. | yes |
| `runner/verify-video.mjs` | Recording: Chromium's screencast frames with their times, made into an mp4 by ffmpeg. | yes |
| `runner/fake-mic.mjs` | `attachLive`: a microphone that can be played into at any time (added to the existing module). | yes |
| `kit/verify.mjs`, `kit/audio/notes.mjs` | Violin's part: probes, and scripted playing from a line of notes. | no (each app's own) |
| `test/verify.test.mjs` | The tool's own checks, against a stand-in kit it writes itself. | yes |
| `test/verify-violin.mjs` | Violin's checks: the notation, and a Fix through the tool. | no |

Decisions taken while building it (the record is in `DECISIONS.md`, 2026-12-08):

- **A session process, not one long script.** The subcommands must be separate commands, and the page must
  survive between them, so something has to hold the browser. `start` launches a detached Node process that
  listens on a loopback port chosen by the system; the port and a random token are in the session's file
  (readable by the user only), and every request must carry the token.
- **Recording is Chromium's screencast, not Playwright's video.** Playwright records a browser context from
  its creation to its close, so recording "from now" would mean reloading the page and losing its state. The
  session asks Chromium for screencast frames (what Playwright's video is made from), keeps each with its
  time, and ffmpeg makes a constant 30 frames-a-second H.264 mp4 at up to 720 px wide. This works the same
  with every Playwright version the runner accepts. The page is captured at twice its CSS size, as in the
  demo recorder, so a phone-sized page is sharp.
- **The microphone is live.** The demo recorder plays one WAV when the page opens the microphone. Here the
  page's `getUserMedia({ audio })` is answered with a stream that clips can be played into at any time; a clip
  played before the microphone is open waits, decoded, and starts from its first sample the moment the page
  opens it. The app's code is unchanged. What was played is mixed onto the video's sound track at the moment it
  was heard.
- **Animation frames run on a 16 ms timer** in a session (as in the demo recorder with scripted audio), so
  that capturing video never slows a page that listens on animation frames. `--no-steady-frames` turns it off.
- **Reading every frame is `watch`.** It runs inside the page on its animation frames and keeps changes only,
  with a frame count, so nothing between two commands is missed and the output stays small.
- **Probes keep checks short and honest.** `eval` can read anything, but an expression full of the app's
  internals is hard to review. The kit names the useful ones (`@watch`, `@fix`, `@screen`, …), with a sentence
  each (`probes`).

## What the one-off scripts become

`demo/test/fix-mode.mjs` and `demo/test/fix-held.mjs` were written by hand for one pull request. Their parts map
onto subcommands:

| In the script | With the tool |
|---|---|
| `kit.start`, `page.goto(srv.loadUrl())`, `kit.ready` | `start` |
| `page.evaluate(() => selectEx(id))` | `eval 'selectEx("…")'` |
| `watchInfo(page)` | `eval @watch` |
| `fixWav(...)` + `mic.attach` | `audio play --notes "…"` (or `--passage` for a slide) |
| `page.click("#fixNoteBtn")` | `click "#fixNoteBtn"` |
| `follow(page, until)` | `wait --for '…'`, then `eval @fix` |
| the `requestAnimationFrame` loop that fills `window.__screen` | `watch start @screen` … `watch stop --json` |
| `progress(page)` before and after | `eval @progress` before and after |
| `--url <base URL>` (test another build) | not offered: see "What it will not do" |

`demo/test/verify-violin.mjs` runs two of their cases this way (a progression with both notes held; a finger
that lands off and slides in), as a check that the subcommands are enough.

## For another app (workout)

Copy the shared files above (workout's drift check lists them as "new upstream") and add to the kit, all
optional (`demo/CONTRACT.md`, "Verification"):

```js
export default {
  app, viewport, start, ready,          // as for demos
  verify: {
    probes: { name: { about: "one sentence", expr: "a JavaScript expression that returns JSON" } },
    audio: ({ notes, passage, leadIn, file }) => ({ timeline }),   // only if the app listens: write a WAV to `file`
    audioHelp: "the notation, shown in `audio play --help`",
  },
};
```

Without `verify`, everything except `eval @name` and `audio play --notes / --passage` works. A kit whose `start`
takes long (workout builds images on a first start) should be started with `start --timeout <seconds>`.

## Not built

- **Before-and-after in one command.** Recording the same steps on the base branch and on the change, side by
  side, would be the best proof of a fix. For now: run the steps in a second checkout with `--session before`.
- **Narration.** The demo runner speaks its captions; a proof video has captions only. The scripted audio is
  on the sound track instead.
- **Several pages, file uploads, drag gestures, touch.** No change so far has needed them.
- **A replay of `actions.jsonl`.** The log is a record, not a script; replaying it would make it one.
- **A check command with pass/fail assertions.** The calling session compares outputs itself (`--json`); the
  tool reports, it does not judge.
