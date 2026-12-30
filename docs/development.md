# Development

How to run Fingerboard Coach locally, the tests, and what each file does. Feature behaviour is in the [guide](guide.md).

## Run it

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765 and allow microphone access. Chrome and Safari both work. It needs no installs and no internet, and your progress stays in the browser.

- **iPad:** turn on **iPad mic mode** in Settings. The iPad's raw mic (which gives the most accurate pitch on Mac and iPhone) comes through about 40 dB too quiet to use, so this switches to Safari's voice-processed mic.
- `mic-check.html` runs a few microphone setups side by side and produces a report. Use it when the app can't hear the mic on a particular device.
- `?sim` in the URL replaces the mic with a synthetic tone generator (useful for trying it without a violin).
- GitHub runs every `test/*.test.js` and the connector's tests on each pull request (`.github/workflows/tests.yml`). The browser tests in `demo/test/` are run by hand.
- `node test/page.test.js` checks that no function in `index.html` is declared twice: the second one would silently replace the first.
- `node test/pitch.test.js` checks the pitch detector against synthesized violin-like tones (A3–B6).
- `node test/piece.test.js` checks note splitting, intonation (including vibrato) and timing analysis on synthetic performances.
- `node test/drills.test.js` checks drill import/export, including that every built-in drill exports and re-imports unchanged.
- `node test/practicelog.test.js` checks the practice log: storage limits, backfill, ranges and sessions, patterns, and before/after for imported drills.
- `node test/plan.test.js` checks practice plan import (keys, strings, parts, errors), the session rotation, the calendar and the streak.
- `node test/sync.test.js` checks the sync merge (both devices' progress kept, settings per device, imported drills merged by title).
- `node test/mirror.test.js` checks which recordings are uploaded, downloaded and deleted (an emptied server or a cleared browser deletes nothing), and the Ear tab's notes as WAV files.
- `node demo/test/server-files.mjs` (after `npm --prefix demo ci` and `npm --prefix mcp ci`) runs recordings on the server end to end: several browsers on one account against the platform's real storage server (platform-kit, pinned in `demo/package.json`) and a folder, with a stand-in Pocket ID and scripted audio. A recording made on one plays on another, deletions (offline ones too), an emptied server, a cleared browser, someone else's account, a token that runs out, a long upload that goes on after the connection dropped, and a sign-in that can't be renewed just now. `--shots <dir>` saves the screens.
- `node test/runs.test.js` checks which practice recordings are uploaded, forgotten and preserved, the 30 days, which audio stays on a device, and the first, best and latest of a drill.
- `node demo/test/pages.mjs [--engine webkit]` runs pages of sheet music end to end, on the same setup: a photo added, a marked copy added on another device, the storage refusing Claude, deletions, offline.
- `node demo/test/practice-recordings.mjs` runs practice recordings end to end, on the same setup (`demo/test/devices.mjs`): recorded and played from the results, listed on another device without loading any audio, preserved and deleted there (offline too), 30 days later, a day at once, someone else in the same browser, a full server, a browser that can't record, and playback stopping when the results close. `--engine webkit` runs it in Safari's engine, with the app's simulator instead of scripted audio; `--part 1` to `4` runs one part of it; `--shots <dir>` saves the screens.
- `node test/fix.test.js` checks the Watch line rule and Fix mode: sets, breaks, misses, the quiet gap, the progression, tolerance per medal level, repetitions judged from the touchdown (a slid landing is a miss; after a shift, where it settles), the clean-tries setting (its range, and changing it during a fix), which note the screen shows (`Fix.showing`: an accepted note stays while it still sounds; playing on before the quiet is flagged; in a break and when done it is still a note of the fix) and the fix log. `node demo/test/fix-mode.mjs` runs it end to end with scripted audio, including a finger that slides in, the setting changed from the Fix panel, notes held long after they were accepted (a whole tone and a semitone apart), playing on without a stop, and the card's note name and fingering read on every frame of a break and of "Done for now" (they are one note's, also while another note is played). `node demo/test/fix-held.mjs` plays a progression seven ways (held, slurred, without stopping) and checks that none is counted as a miss; it records what was tried after the owner's report of 2026-11-22 and is not a reproduction of a logged miss. Both take `--url <base URL>` to test another build.
- `node test/scales.test.js` checks scale spelling and generated fingerings for every key and scale type across a range of string and position choices.
- `node test/ear.test.js` checks the Ear tab: the stages' notes, questions (never the reference note, about a quarter in tune, weighted towards misses), grading, the cents ladder and medals; which notes go on which strings, which-string questions from partial recordings, and their medals.
- `node test/landing.test.js` checks where a note touched down, slides into it, corrections while it's held, and Place mode tries, on synthetic pitch tracks.
- `node test/context.test.js` checks intonation by context: the same notes up against down, after shifts, and after frame changes (accidentals, moved fingers, stretches) against the same notes elsewhere, and open strings that are out of tune.
- `node demo/test/landing.mjs` runs the app in headless Chromium with scripted violin-like audio as the mic: slides in Flow, Place mode's lift-and-place, and the accidental coach's note. `--shots <dir>` saves the results screens; `--url` tests a deployed copy.
- `node demo/test/feedback.mjs` runs the results' comparison with earlier runs, the open-string tuning note, Check my tuning, and a drill arriving with a sync, end to end with scripted audio. `--shots <dir>` saves the screens.
- `node test/works.test.js` checks the piece format, saving a piece, where each passage stands, the three-step session, and that a piece added on another device survives a sync.
- `node test/score.test.js` checks reading MusicXML, `.mxl` and MIDI into passages (ties, chords, voices, pickups, 6/8, slurs, triplets, spelling, fingerings), and that the app accepts every drill made. All its music is made up.
- `node demo/test/piece-home.mjs` runs My piece end to end: the search link, opening a score file, the session's steps, a reload, deleting, and a piece arriving with a sync. `--shots <dir>` saves the screens.
- `node demo/test/recordings.mjs` runs kept piece recordings end to end: two performances recorded, a reload, ▶ on a kept one, Then and now, and deleting. `--shots <dir>` saves the report.
- `node test/staff.test.js` checks the treble staff: note placement, key signatures for every kind of key, accidentals (including courtesy accidentals) and ledger lines; and rhythm drills as sheet music: which note values and ties a length is written with, rests, beams, bar lines, accidentals by the bar, 3/8 and 6/8 (values, beams in threes, ties over the middle of the bar), slurs (which side, and clear of the notes under them), and that every rhythm pack can be written out.
- `node test/compare.test.js` checks what goes under each note in a rhythm run's results (every failed note shows why), and cutting its recording to the first downbeat.
- `node demo/test/fix-frame.mjs` runs Fix my hand frame end to end with scripted audio: from the Watch line of a rhythm drill, from a run's coach's notes and after Fix this note; a gap too wide, a whole hand flat, a finger out of order, and the log. `--shots <dir>` saves the screens; `--url` tests another build. The rules themselves (the frame's notes, the gaps, the orders) are in `test/fix.test.js`.
- `node demo/test/metronome.mjs` runs rhythm drills against their click with scripted audio: clicks on 16ths and the count under them, a run that's even but 5% fast, one with the clicks themselves in the microphone, one long note left early, clicks taken away and brought back, and no 16ths above ♩=60. `--shots <dir>` saves the screens; `--url` tests another build. The player's own beat and the ladder have their own checks in `test/rhythm.test.js`.
- `node demo/test/six-eight.mjs` runs a 6/8 drill with slurs end to end with scripted audio: the notation, the count and tempo in 8ths, the clicks to pick from, a run slurred with no gap between the notes, and the next run's clicks. `--shots <dir>` saves the screens; `--url` tests another build.
- `node demo/test/parts.mjs` runs a passage with a pickup and several passages joined into one part, end to end with scripted audio: the short first bar, coming in during the count-in, the shared pickup played once, results passage by passage, the part's own record, and a reload. `--shots <dir>` saves the screens; `--url` tests another build. How passages are joined has its own checks in `test/works.test.js`.
- `node demo/test/yours.mjs` runs a rhythm drill's results end to end with scripted audio: the numbers under each note, the recording lined up with the written rhythm, playing it back, hands-free start waiting after it, and a browser that can't record. `--shots <dir>` saves the screens; `--url` tests another build.
- `node demo/test/hear-it.mjs` runs a rhythm drill before it's played, end to end with scripted audio: the notation, Hear it with the microphone off (it sounds, and the microphone stays off), and hands-free start waiting after it. `--shots <dir>` saves the screens; `--url` tests another build.
- `cd mcp && npm ci && npm test` checks Claude's connector: every tool on a fixture built with the app's own modules (`add_drills` adds and replaces by title like the app's Import, and saves nothing if any drill is invalid), and the HTTP server with a stand-in Pocket ID (tokens for another resource, another issuer, expired, or from someone outside the allowed group are refused before anything is read), and the recordings' store (only their owner reaches them, only with the page's own token; late and repeated requests; limits; uploads that break off). With `TEST_DATABASE_URL` set to a database that has `db/migrations` applied, it also checks that the server reads and writes only the caller's own row, cannot write in a read, and redoes an added drill when a device saved in between.
- `node test/curriculum.test.js` checks the Path graph (every skill can be fingered, prerequisites come first, keys need the positions claimed), its drills in both directions, the run metrics, and how skills progress.

## The README's clip

```bash
npm --prefix demo ci && npm --prefix mcp ci
node demo/loop/capture.mjs     # films the app, about 40 s
node demo/loop/compose.mjs     # cuts docs/media/loop.gif, and an mp4 in demo/out/loop/
```

It runs the app with its own sync and Claude's connector on this machine, on made-up practice. Claude's session is kept in `demo/loop/agent-round.json` and replayed; `capture.mjs --agent` asks Claude again. To use a real violin instead of scripted playing, set `TAKE_BEFORE`, `TAKE_DRILL` and `TAKE_AFTER` to WAV files (the header of `capture.mjs` says what to play).

The picture of a run's results (`docs/media/yours.png`) is cut from what `node demo/test/yours.mjs --shots <dir>` saves:

```bash
ffmpeg -i <dir>/1-yours.png -vf "crop=1386:924:488:578" -frames:v 1 docs/media/yours.png
```

## Files

- `index.html`: the app (UI, drills, scoring, progress)
- `piece.js`: Piece tab analysis (note splitting, intonation, metronome and free timing, reports)
- `practicelog.js`: the 90-day practice log and its export for Claude (patterns, progress, before/after for imported drills)
- `fix.js`: the Watch line (which note in a drill keeps landing off) and Fix this note / Fix this progression / Fix my hand frame (sets, breaks, the gaps between fingers, the fix log); repetitions are judged with `landing.js`
- `plan.js`: practice plan format (documentation, validation), session rotation, calendar, streak and report days
- `drills.js`: custom drill format (documentation, validation, import/export)
- `takes.js`: piece recordings kept on the device (IndexedDB), apart from the synced progress
- `pages.js`: pages of sheet music for a piece (IndexedDB): photos and pictures the player adds
- `runs.js`: recordings of practice runs: which stay, for how long, and what this device keeps of them (IndexedDB)
- `mirror.js`: when signed in, copies piece recordings, the Ear tab's notes and pages of sheet music between this device and the server, and gives `runs.js` its turn with the server
- `works.js`: pieces being learned: the format (documentation, validation), saving, where each passage stands and the short session
- `score.js`: reads MusicXML, `.mxl` and MIDI files into a piece: notes, passages, fingerings
- `curriculum.js`: Path mode (skill graph, drills per skill and direction, run metrics and pass criteria, tempo, mastery and review, what to practise next)
- `ear.js`: Ear tab (stages, questions, grading, the adaptive cents ladder, medals; which-string notes, questions and medals)
- `ear-tap.js`: AudioWorklet that passes the mic's samples to the Ear tab's recorder and to a rhythm run's
- `compare.js`: a rhythm run next to the page: the pitch, time and length under each note, and its recording cut to the first downbeat
- `scales.js`: scale spelling, position fingerings (including open strings), finger patterns and scale-run routing through the chosen positions
- `landing.js`: where a finger touched down, slides into a note and corrections while it's held, and Place mode tries
- `context.js`: intonation by context (up vs down, after shifts, after frame changes), for the coach's notes, the practice log and the Piece tab
- `staff.js`: the drill's notes on a treble staff (key signature, accidentals, ledger lines), and a rhythm drill's as sheet music (values, stems, beams, rests, slurs, bar lines), drawn as SVG with Bravura glyph outlines (SIL Open Font License)
- `mcp/`: Claude's connector (DECISIONS.md, 2026-12-12): `server.mjs` (HTTP, sign-in challenge, metadata), `auth.mjs` (token and group checks), `store.mjs` (reads and saves the caller's synced state), `mcp.mjs` (the tools), `tools.mjs` (what each tool returns or changes, using the app's modules), `imslp.mjs` (the music search; IMSLP's public API only)
- `pitch.js`: McLeod pitch detector; the app narrows its frequency range to the current drill's notes so it doesn't jump octaves

## Sources for design claims

A claim on the **Why it works** tab names its source, or says it's the app's own design choice. Sources live in [references.md](references.md), with how strong each is and what it's used for. They're numbered the same in the tab's **Sources** card. Check each citation against the publisher, a DOI record, ERIC or the author's page before adding it, and say when a paper wasn't read in full.

