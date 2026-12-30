# Decisions

A running log of decisions about how this repository is built and run, newest
first. Each entry says what was decided, who decided, and which alternatives
were rejected and why, so a later session does not reopen a settled question
without new information.

Product decisions about individual proposals (approved, rejected, parked) are
not here: they are in [scout/decisions.md](scout/decisions.md), which the
scout reads before each run.

Add an entry in the pull request that carries the change, or in a small pull
request of its own. Format:

```
## YYYY-MM-DD · <what was decided>
- Decided by: <the owner, in their words where possible | an agent session, on the owner's behalf>
- Decision: <one or two sentences>
- Rejected: <alternative> — <why>
- Revisit if: <what would change the answer>
```

## 2026-12-29 · Pages of sheet music, added by hand
- Decided by: the owner, on 2026-12-29: "Storage should continue to refuse Claude.", and on a way for Claude to hand in the copies it marks up: "Let's skip this feature. I will upload the pictures from the chat manually for now and depending on usage I will decide if this is worth improving". How: an agent session, on the owner's behalf.
- Decision: a piece has **Pages**. The player adds photos and pictures, such as a copy that Claude marked up in a chat. They are kept like piece recordings: on every signed-in device and in the storage, until they or their piece are deleted (`pages.js`).
- Decision: the storage takes only the app's own sign-in, as before. The connector has nothing for pages.
- Decision: the app draws every picture afresh as a JPEG of at most 2400 pixels. That makes a camera photo small enough, and leaves its place and time behind.
- Rejected for now: Claude handing its copy in through the connector. Connectors can't be given files from a chat, so it needs an upload address of its own, and only some chats may reach this server.
- Known limit: a page added on one device while its piece is deleted on another stays in the storage, unseen.
- Revisit if: adding pages by hand becomes a chore.

## 2026-12-29 · Every practice run is recorded, for 30 days unless it's preserved
- Decided by: the owner, on 2026-12-29: "Yes. And add a page where I can listen to them and manage them. I think the retention should be 30 days unless I click "preserve"", to a proposal to record every run while signed in, keep them all on the server and the recent ones on the device; and: "the recording should be lazy loaded". Details: an agent session, on the owner's behalf.
- Decision: this replaces the line of 2026-12-28 that a run's recording "stays in memory until the next run" and "is never saved". A finished run is recorded while signed in (`runs.js`), stored on the server, and deleted 30 days after it was made unless it's preserved. Signed out, nothing is recorded.
- Decision: the server deletes them, not the app, so the 30 days also hold when nobody opens the app. It leaves no record of that: every copy's days are over by themselves, and it refuses one that is uploaded later.
- Decision: devices know the whole list but download no audio until a recording is played. A device keeps the audio of its latest 20, and of any that the server doesn't have yet.
- Decision: a run that's stopped or restarted isn't kept, because it has no results to go with. Fixes aren't recorded either: they are many short tries, not a run.
- Decision: "Delete all of this day" and "Reset all progress" leave preserved recordings alone.
- Decision: the connector no longer has its own storage server (`mcp/files.mjs`). The platform's (platform-kit) has served the recordings since 2026-12-29, and only that one knows the 30 days.
- Rejected: every device keeps every recording, as with piece recordings: an hour of practice is about 40 MB. A deletion record for each expired recording: about 30 a day, and nothing would read them. Playing from the server while it loads: the player can't send the sign-in, and a run is under a megabyte or two. Keeping only the first, best and latest: the owner asked for every run; the page marks those three.
- Revisit if: the owner misses recordings of stopped runs or fixes, 5 GB fills up within the 30 days, or a recording takes long to start on a slow connection.

## 2026-12-29 · Long recordings are uploaded in pieces
- Decided by: the owner, "Yes" on 2026-12-29 to sending recordings in small pieces instead of a longer limit on the platform's proxy. Details: an agent session, on the owner's behalf.
- Decision: a file over 512 KiB goes up in pieces of that size (`send` in `mirror.js`, `PATCH /files/…` in `mcp/files.mjs`). The proxy cuts every request after 60 seconds, which stopped a 10-minute recording (7 MB) below about 1 Mbit/s; a piece fits from 70 kbit/s up. After a lost connection the upload goes on from what the server has. Shorter files still go in one request.
- Decision: pieces use a method of their own, so a server from before this change refuses them (405) instead of taking a piece for the whole file.
- Rejected: a longer limit on the proxy: it would hold for every app behind it, and a dropped connection would still start over. A ready-made protocol (tus): a dependency on both sides for what is one more request type here.
- Revisit if: uploads fail on connections slower than 70 kbit/s, or files other than recordings get much larger.

## 2026-12-28 · Recordings are also stored on the server, when signed in
- Decided by: the owner, on 2026-12-28: "we need a feature in the violin practice system that allows us to store these blobs (annotated copies of sheet music I give to claude session, my recordings from practice sessions and ear training recordings server side", and "The plan looks fine, go ahead and implement" on a proposal with the design, the backups and the wording below. Details: an agent session, on the owner's behalf.
- Decision: the rule of 2026-12-21, that audio stays on the device, becomes: "Recordings stay on your device unless you sign in. Signed in, they're also stored on the server, and the app opens them only for your account. Deleting one removes it from the app; encrypted backups drop it within about six months." It says the app opens them only for your account, because whoever runs the server could reach the files.
- Decision: this first step covers what devices already keep: the last 10 piece recordings and the Ear tab's notes. Every practice run comes next, then photos of the page.
- Decision: the connector's server (`mcp/files.mjs`) stores them, at `/files`, on a volume of the platform's encrypted data disk. It takes only the page's own token, and Claude's token can't open it.
- Decision: every signed-in device keeps all of them, so they play offline and nothing changes where the app plays them (`mirror.js`).
- Decision: a deletion is a record of its own on the server. A recording that is merely missing is never taken for a deleted one, so a cleared browser, or a server disk that was lost or restored, gets its recordings back instead of deleting the other copies.
- Rejected: files in Postgres, because every database backup would carry the audio. Azure Blob directly: its own keys and backups, for space that isn't needed. A separate upload service: one more image, and it nearly fills a preview's memory. Shorter backups, about three weeks: six months also covers a recording deleted by accident. Keeping each file's list in the progress document: it's capped at 4 MiB, and a file and its entry could disagree.
- Revisit if: someone the owner doesn't know gets an account, recordings come near 5 GB for one person, or a long recording fails to upload on a slow connection (uploads aren't resumed).

## 2026-12-28 · Several passages can be played as one part
- Decided by: the owner, on 2026-12-28: "When I practice passages, I want to be able to select multiple passages so I can play a bigger part together". How: an agent session, on the owner's behalf.
- Decision: a part is put together from the passages' own drills each time it's opened, so it follows them when they change. Only the choice of passages is saved. Its runs, medals and tempo are its own; "clean" still means a passage passed on its own.
- Decision: the choices are the places in the piece, not the passages. A passage's `bars` may list every place it comes ("1–4, 19–22"), so a page with repeats can be played through. When the bar numbers don't run through the piece, each passage is there once, in order.
- Decision: a pickup the passage before already ends with is played once. Passages that don't follow each other start on the next bar line, after rests.
- Rejected: marking every passage in a clean part as clean: 85% of a long part can hide one passage that isn't. Playing in the order of tapping: tapping 5–6 before 1–4 would play them backwards. Joining different metres: a drill, its click and its staff have one. A drill saved for every part: My drills would fill up with combinations.
- Revisit if: the owner wants more than 400 notes (about two pages) in one run, or wants to play across a change of metre.

## 2026-12-28 · A drill can start with a pickup
- Decided by: the owner, on 2026-12-28: "The drills skip the pickup note and add the pickup note for the next drill into the current drill at the end", and then: "I dont mind the pickup note to be included in the end too. That ensures continuity". How: an agent session, on the owner's behalf.
- Decision: `pickup`, an optional number of beats before the first bar line, still in version 1 of the drill format. The notes are placed before beat 0, so every count, bar line and score after them stays as it was. It's played in the last part of the count-in bar.
- Decision: a passage starts with its own pickup and may still end with the next one's.
- Decision: the count-in of a rhythm drill counts up (1 2 3 4) instead of down, or the pickup on "4 &" would come under a 1.
- Rejected: rests up to the pickup, which is what the format asked for until now: a silent bar after the count-in, and a staff that doesn't look like the page. Working out pickups inside a score file: a file doesn't mark where phrases start, so only one at the very beginning is kept.
- Revisit if: coming in during the count-in turns out to be hard at 30 BPM; then two bars of count-in.

## 2026-12-28 · Drills can be in 3/8 and 6/8, and can carry slurs
- Decided by: the owner, on 2026-12-28: "We do need support for slurs", with two pages in 6/8 and 3/8 to add. Both were what the notation decision of the same day said to wait for. How: an agent session, on the owner's behalf.
- Decision: two optional fields in the drill format, still version 1. `beatUnit: 8` on the drill makes a beat an 8th, for its lengths, its tempo and its clicks. `slur: true` on a note puts it in the same bow as the next one. Drills without them are read, drawn and scored exactly as before.
- Decision: slurs are shown and played by Hear it, not scored. The app hears where notes start; whether the bow changed in between isn't something it can tell reliably, and saying so would mark correct playing wrong.
- Decision: MusicXML files bring their slurs and their 8th-note beat with them. MIDI has neither.
- Rejected: a dotted quarter as the beat in 6/8, which is how it's felt at speed: at practice tempo that is one click every few seconds, and 8th clicks are what helps then. A slur as a pair of start and end marks, as in MusicXML: a missing end would run on through the drill. 9/8 and 12/8 as they are: no drill needs them, so a score file in either still comes out in bars of 3 or 6. Staccato dots, bow directions and dynamics: not asked for.
- Revisit if: the owner plays a 3/8 or 6/8 passage faster than ♪=200, where the tempo setting ends, or misses the dots and bow marks while reading.

## 2026-12-28 · A rhythm run is timed against the player's own beat when it was even; the clicks follow staying with them
- Decided by: the owner, on 2026-12-28: "It is very hard to use the ticks to play the rhythm" and "I would love a way to help me improve my rhythm using a metronome", then "Build all 3 of the ideas", the third being a click on every 16th that thins out as they stay with it, and results that say "even, but 4% fast" instead of marking every later note wrong. How: an agent session, on the owner's behalf.
- Decision: two questions, answered apart. Was the rhythm right (scored, and it can pass)? Was it with the click (said in the results, and it sets how many clicks the next run gets)? Until now the second decided the first.
- Decision: the player's beat is one straight line through the note starts, up to 10% off the click, that may jump where they came in early or late. A run with 85% of its notes on the click is judged by the click, exactly as before; below that, the player's beat has to explain at least 2 notes more than the click does.
- Decision: clicks go 16ths, 8ths, beats after 3 runs in a row with the click, even when the pitch wasn't clean. It used to take 3 clean passes, so a player with pitch still to fix never got past the first step.
- Decision: 16ths only down where they're 250 ms apart or more (♩=60). A subdivided click helps less as it gets denser and turns into a cost at 200–250 ms (Repp 2003, J. Motor Behavior 35, 355–370).
- Evidence: the owner's runs from 22 and 28 December. Most had far more notes on a steady beat of their own than on the click, and that beat was a few percent off.
- Rejected: widening the on-time window: a steady 4% is more than half a second after two slow bars. A click that follows the player: then there's nothing to stay with. Leaving medals to the click alone: the medal says the passage is learnt, and an even run a little off the tempo shows that; the goal tempo still asks for the click.
- Revisit if: runs pass as even that a listener would call unsteady, or the clicks never thin out.

## 2026-12-28 · Fix my hand frame judges the gaps between fingers, in mixed orders
- Decided by: the owner, on 2026-12-28: "I might actually be putting the right finger down, but the previous finger or the next finger might not be correct", so "notes on the scale so that I can get all of them correctly with all 4 fingers when one finger goes wrong. And it doesn't have to be a proper ascending or descending scale. It could be different notes mixed together". How: an agent session, on the owner's behalf.
- Decision: a third kind of fix beside the note and the progression. A try is the four fingers on one string in one position, once each in a mixed order. It is clean when the three gaps between neighbouring fingers and the hand's average are within the drill's tolerance. The note's own fix stays the first step; the hand frame is offered next to it, after it, and from a run's coach's notes.
- Decision: a finger out of order isn't a miss. The order is new to the player on purpose, and a reading slip says nothing about the hand.
- Decision: the Watch line shows under rhythm drills too. It was only under plain ones, so a passage from a piece never offered a fix outside the piece's session.
- Rejected: judging each finger on its own, as four note fixes would: each can pass while two neighbours lean apart. Ignoring the average: a hand that slid a quarter of a step would pass with perfect gaps. Longer patterns than four notes: they add reading, not information about the gaps. Adding ready-made hand frame drills to My drills: a fix finds the string, position and key by itself.
- Revisit if: the practice log shows gaps getting better in fixes but not in the next runs.

## 2026-12-28 · A rhythm run's results show and play yours against the page
- Decided by: the owner, on 2026-12-28: "when I was reviewing the notes, I don't actually know how different my playthrough for the drill is in terms of the reference that we're using and what I'm playing", and "Build all 3 of the ideas". How: an agent session, on the owner's behalf.
- Decision: the results of a rhythm drill write the notes out again with pitch, time and (when cut short) length under each, and play the run, the written rhythm, or both. The charts that were there are one tap away, under More.
- Decision: the run is recorded as samples on the audio clock, not with MediaRecorder as piece recordings are: MediaRecorder doesn't say when its first sample was, and a run played 50 ms off the click would show a mistake nobody made.
- Decision: the recording stays in memory until the next run. It is never saved, synced or exported, which keeps the rule of 2026-12-21.
- Rejected: moving each played notehead sideways and up or down from the written one: a 30¢ miss is about a seventh of a line space at most, too small to see from the stand, and time isn't to scale on printed music. The same view for drills without a rhythm: they have no timing to compare, and their landing chart already has the pitch.
- Revisit if: the owner wants to keep a run to compare with a later one.

## 2026-12-28 · Rhythm drills are written out as sheet music, and Hear it never listens
- Decided by: the owner, after a first practice on a real piece, on 2026-12-28: "That makes it really hard to know what is the rhythm that I'm playing and gets in the way of sight reading. Let's include proper sheet music notations", and "hear it activates listening mode which might be a bug". How: an agent session, on the owner's behalf.
- Decision: `staff.js` writes a drill whose notes have `beats` with note values, stems, beams, flags, dots, ties, triplets, rests, bar lines and a time signature. The lanes stay above it: they show the count and the playhead. A drill without a rhythm keeps plain noteheads, because stems would claim a rhythm nobody wrote.
- Decision: Hear it plays without opening the microphone. If the microphone is already on, hands-free start waits for Start afterwards: the first thing a player does after listening is try the notes, and that started a scored run.
- Rejected: a notation library (VexFlow and the like), because the app has no dependencies and works offline, and this needs one voice on one staff; the glyphs come from the same font outlines the staff already used. A new field in the drill format for the beat's note value, slurs and bowings: no drill needs it yet, so 6/8 shows its 8ths as quarters.
- Revisit if: the owner learns a piece in 6/8, or misses slurs and bowings while reading.

## 2026-12-22 · The README's clip shows a real Claude session, and its playing is scripted for now
- Decided by: the owner, on 2026-12-22: "we need a demo that shows the power of the agent loop", within five seconds, because the first clip looked like "just a tuner". How: an agent session, on the owner's behalf.
- Decision: `demo/loop/` films the app and Claude side by side, both on the real connector. Claude's words, tool calls and price come from a kept session (`agent-round.json`); the before and after come from the app's results. Nothing on screen is written by hand except the headings and labels.
- Rejected: a mocked-up chat, because the claim is that the agent finds the habit in the data. (Its instructions, kept with the session, ask it to look across drills for one habit; they don't say which.) Asking Claude on every recording: slower, it costs, and the clip would change each time.
- Revisit if: the owner records their own violin (#59), or the connector's tools change enough that the kept session no longer matches them.

## 2026-12-21 · Piece recordings are kept on the device, next to their analyses
- Superseded in part (2026-12-28, entry above): when signed in, recordings are also stored on the server.
- Decided by: the owner: issue #17, approved on 2026-11-19, and "I agree with your suggestions, go ahead and implement them" on 2026-12-21. Details: an agent session, on the owner's behalf.
- Decision: the audio of the performances in `DB.pieces` (at most 10) is kept in its own IndexedDB database (`takes.js`), in the browser's own recording format at about 96 kbit/s. It is never synced or exported, like the Ear tab's recordings. Then and now plays an earlier performance of the same piece, then this one.
- Decision: when the ten are full, the first performance of each of the last four pieces is the last to go (`PieceIO.keep`). With plain newest-first, a player who records daily would lose the "then" within two weeks.
- Rejected: syncing recordings, because the owner's rule is that audio stays on the device. Scoring one performance against the other in Then and now: it is for listening; the reports already have the numbers.
- Revisit if: recordings vanish in Safari (it may clear a site's storage after long disuse), or the owner wants to share one with a teacher.

## 2026-12-21 · The piece being learned is the home view, and music is searched, never fetched
- Decided by: the owner, on 2026-12-21: "I want to be able to add support for searching music without needing to take pictures", and, to making the piece the home view, "I agree with your suggestions, go ahead and implement them". How it is built: an agent session, on the owner's behalf.
- Decision: a piece (`DB.works`, format `fingerboard-coach/piece@1`, `works.js`) is an ordered list of passages holding drill titles. The drills live in My drills, so medals, reports and the practice log need nothing new. It syncs by `id`. It is not `DB.pieces`, which are recordings.
- Decision: My piece is the first view, and the default once a piece exists. A passage's session is play it, fix one spot, play it again, worked out from the day's runs and fixes rather than stored. No countdown, target number of days or streak.
- Decision: score files (MusicXML, .mxl, MIDI) are read on the device by `score.js`, written for this with no dependency. What it can't write as a drill it leaves out and names; it never guesses a note.
- Decision: the connector gets `find_music`, `get_my_pieces`, `add_piece` and `set_practice_plan`. This answers the 2026-12-12 entry's "revisit if the owner wants Claude to change other things". Both writes use the app's own validation; any error saves nothing. Replacing a plan asks Claude to get a yes first.
- Decision: `find_music` calls only `https://imslp.org/api.php`, one request at a time, two seconds apart (its robots.txt), cached for an hour. Only the search words are sent. It reads the rendered page, because a page's source says "Public Domain" for files IMSLP tags "Non-PD US".
- Rejected: downloading scores for the player. robots.txt keeps the files from robots, and whether a file may be copied depends on the player's country: every file of the owner's own example, Küchler's Op. 15 (1937), is tagged as probably still protected in the United States. Search results inside the page: IMSLP sends no CORS header, so it would need the page's sign-in accepted by a new server route. Reading notes from a PDF in the app: that is music recognition, which Claude does in the chat with the player checking. Shipping any of the concertino's notes in this public repository.
- Revisit if: the owner wants results inside the app, or IMSLP's API changes or goes away.

## 2026-12-21 · Progress is compared on one yardstick, and an open string is never a finger problem
- Decided by: the owner, on 2026-12-21, agreeing to a review of the app ("I agree with your suggestions, go ahead and implement them"). The thresholds: an agent session, on the owner's behalf.
- What was found: the practice log's trend compared `inTuneRate`, which is measured against each run's own tolerance. Playing the same way after the target went from ±25¢ to ±15¢ read as "worse". The coach's notes also told the player to move a finger for an open string.
- Decision: trends compare `within15Rate` (share within ±15¢, whatever the run's target) and the average miss. `inTuneRate` stays in the export, described as target-dependent. The results open with this run against the last five of the same drill, mode and tempo (`PracticeLog.compare`), open strings left out. An open string 8¢ or more off is reported as tuning (`Context.tuning`). Scoring and medals do not change.
- Decision: Check my tuning reads all four open strings and ends when each is within ±5¢. It is offered once a day and never required.
- Decision: a sync that brings new drills rebuilds the practice list at once. Before, a drill added by Claude could be practised only after a reload.
- Rejected: scoring open strings as always in tune, because the violin really is out and the player should hear that. Refusing to start until the violin is tuned, because it puts a step between the player and playing. Comparing scores between runs, because the score moves with the target.
- Revisit if: the 8¢ or ±5¢ limits nag on a violin that is in tune.

## 2026-12-12 · Claude reads practice and adds drills through an MCP connector, at /mcp, signed in like workout's
- Decided by: the owner asked for it on 2026-12-12 ("we should just queue off an MCP build for this and then get the connector going"; the drill format, coach notes and sessions are "meant to be such that they could be read by you"), and then for adding drills: "Have it add tools to add drills as well. The functionality exists." How it is built: an agent session, on the owner's behalf.
- Decision: a small Node server in `mcp/` serves the Model Context Protocol at `https://violin.<domain>/mcp` (Streamable HTTP, stateless, JSON responses). It has eleven read tools over the synced state document: overview, recent sessions, the practice log export, coach notes, drills and one drill's report, the drill and plan formats, Piece reports, the practice plan, Ear training and one note's history. They reuse the app's own modules (`practicelog.js`, `drills.js`, `plan.js`, `ear.js`), so Claude sees the same numbers as the app's exports. Sign-in is workout's (workout-app decision 0027, app-platform record 0193): OAuth 2.1 through the platform's Pocket ID with a client ID metadata document; a token must be the platform issuer's, for this resource (`aud`), and userinfo must give the same `sub` and a group in `MCP_ALLOWED_GROUPS`. The server uses the caller's own row through `api.get_state()` / `api.put_state()` as the runtime role with `request.jwt.claims` set to the token's `iss`/`sub`, so row security decides whose data it is, as it does for PostgREST. Reads run in a READ ONLY transaction. Without its settings it serves only `/health`.
- Decision: one write tool, `add_drills`, is My drills → Import on the server: `DrillIO.parseImport` validates the text exactly as the app does (any error: nothing is saved), and each drill replaces the one with the same title or is added, with `customMeta` added/updated times, as `addCustomDrill` does. It changes only `custom` and `customMeta`, saves with the version it read and, on a conflict (a device synced in between), reads again and redoes the change. Plans, notes and everything else stay read-only.
- Decision: the sync merge keys imported drills (`custom`) by title. They have no id or time stamp, so the merge treated them as a plain list and kept one device's whole list when both sides had changed their drills since the last sync: a drill added by Claude, or imported on another device, was dropped if this device had also imported or deleted one. The app already keeps one drill per title, so title is their identity; drills added, replaced or deleted on either side now merge like any other record list. `customMeta` was already merged per title.
- Rejected: `/api/mcp` as in workout — on the platform the PostgREST route takes every `/api/` request that carries a bearer token, so the connector would never reach this server; `/mcp` is papertrade's path (record 0192). A .NET server like workout's — it would have to re-implement drill validation, the practice log, reports and the ear ladder that the app already has in JavaScript. Reading or writing through PostgREST with the user's token — the token's audience is the MCP resource, not PostgREST, and passing it on would make one token good for both. Adding drills without changing the merge — it works when the device hasn't touched its drills since its last sync, but silently loses the drill when it has. Write tools for plans or notes — not asked for.
- Not covered: the violin recordings made on the Ear tab stay in the device's IndexedDB and are not synced, so the connector cannot see them or which notes have one; `get_ear_training` says so.
- Revisit if: the owner wants Claude to change other things (a plan, settings, notes), or wants the recordings or the list of recorded notes synced.

## 2026-12-08 · In a fix's break and when it is done, the card stays on a note of the fix
- Decided by: an agent session, on the owner's behalf; the orchestrating session, which found it in the proof recording of #51, left the choice between the two ways below to it (#52).
- What was found: in a break and on "Done for now" the fix showed no note of its own (`Fix.showing` returned nothing), so the panel set the card and the fingering line to the first note of the progression once, and the listening loop, acting as a free tuner, then replaced only the name with whatever it heard. In Fix this progression E4 → F♯4, with the F♯ still sounding as the break began, the card read "F♯" over "D string · finger 1", which is E's fingering, and it stayed like that through the break and again when done. It was the same before #39 (`befbfec`).
- Decision: from the first try until the panel is closed, the card, the fingering under it and the tuner are on a note of the fix. `Fix.showing` now answers in a break and when done as well: in a break, the target while it still sounds, then the first note of the next try; when done, the target. So the name and the fingering are always one note's, and a note that is still sounding as the break begins stays on the card, as during a set (the entry below). Another note played in the break or after the fix is done does not take the card; the tuner says "Hearing …", as it does for a note that is not the one asked for during a set. Nothing that is scored changes. `demo/test/fix-mode.mjs` check 14 reads the name and the fingering on every frame of a break and of "Done for now": five of its seven checks fail on main `304c83f`, all pass here.
- Rejected: clearing the fingering line while the card follows the heard note — the mismatch would go, but the break would no longer show what to play next, and the card would keep the name of the last thing heard through ten seconds of silence. Letting the fingering follow the heard note as well — the nearest fingering for a pitch is not always the fix's (an open A against a 4th finger), and the card would then show notes the fix is not about. Leaving the tuner free (naming whatever it hears) while only the card is held — the card and the tuner would then name two different notes when something else is played.
- Revisit if: the owner wants a free tuner back in the break or on "Done for now" (then the card should say that it is only listening, and show no fingering).

## 2026-12-08 · The verification tool's page cannot leave the app by itself
- Decided by: the orchestrating session asked for it, on the owner's behalf, after reading #51 (the owner's rule of 2026-11-19: automated checks run against the app in the session, never a preview). How: an agent session.
- What was found: `goto` and the kit's address were guarded, the page was not. A click on a link to another site (the "Why it works" tab links to its sources) took the session's page there, and every later subcommand then drove that site.
- Decision: the session stops any whole-page navigation (the session's page or a new tab) to an address outside the app before a request is sent; the page stays where it was. It is reported by the subcommand that set it off, kept in `console` as type "blocked" and counted in `status`. If the page ends up outside anyway (the app's own server redirected it, which cannot be stopped ahead of time), it is taken off that site at once, and subcommands that would touch the page refuse with `outside-app` and say how to get back (`reset`, or `goto <path>`). "The app" is the origin the kit started plus any loopback origin the kit lists in `origins`.
- Decision: requests the app itself makes to other hosts (a font, an API, a frame in its page) are let through and the first one per host is noted in `console` as type "external". Stopping them would make the app behave differently under the tool than for a person, and they are no way out: the subcommands act only on the app's own page.
- Rejected: blocking every request to another host — safest on paper, but an app that loads a font or calls an API would then show something else than a person sees, and the recording would prove less. Letting the page go and refusing afterwards — the request would already have been sent, with whatever the page put in it. Resetting the page by itself after it left — it would throw away the app's state without the calling session knowing; saying so and leaving the choice (`reset` or `goto`) is honest. Allowing every loopback address — another port may be the copy of the app someone uses, with real progress in it.
- Revisit if: an app under the tool has a real need to open another site in the page (then the kit names it, as with `origins`, and the reason is recorded), or its own requests to other hosts turn out to carry something they should not.

## 2026-12-08 · A verification tool: one command with a subcommand per action, on a background session
- Decided by: the owner chose to have it, on 2026-11-23, on the playbook's second cut: "1 is also very useful, I missed that" (#46). How it is built: an agent session, on the owner's behalf.
- Decision: `node demo/runner/verify.mjs <subcommand>` drives the app in the checkout and brings back a screenshot or a video, so a pull request for a visible change can carry proof without a script written for it. `start` launches a background session process that starts the app through the demo kit and holds one headless page; every other subcommand asks that process to do one thing and prints the result, as words or as one JSON object, with an error that says what to do next. The generic part is in `demo/runner/` (shared with workout through its drift check), violin's part (named probes, scripted playing from a line of notes) in `demo/kit/`. The design is `demo/VERIFY.md`.
- Decision: it can only drive the app it started on this machine. There is no option for another address, `goto` refuses another host, and a kit that hands back an address that is not loopback is refused (the owner's rule of 2026-11-19: automated checks run against the app in the session, never a preview). So the `--url` option of `demo/test/fix-mode.mjs` has no counterpart here.
- Decision: a session stops itself after 20 minutes unless told otherwise (at most 120) and a recording after 120 seconds (at most 600), so nothing is left running on the shared machine.
- Rejected: one script per proof (what `demo/test/fix-mode.mjs` and `fix-held.mjs` are) — each took a session to write, and a reviewer has to read the script to trust the proof. A long-lived interactive prompt instead of separate commands — a coding session runs commands one at a time and reads each result before the next. Playwright's own video for recording — it runs from a browser context's creation to its close, so recording "from now" would reload the page and lose its state; Chromium's screencast, which that video is made from, can start and stop on a live page, and works with every Playwright version the runner accepts. A Unix socket for the session — its path under a worktree's `demo/.cache` is longer than macOS allows (104 characters); a loopback port with a random token kept in a file only the user can read does the same. A before-and-after mode, narration, assertions with pass or fail, replaying the action log — not needed for the first proof; listed under "Not built" in `demo/VERIFY.md`.
- Rejected: uploading each proof to Downloads with the demo upload token — that token is for demos the owner asked for. For the tool's own pull request the proof files were pushed to a branch holding nothing else and linked from the description.
- Revisit if: proofs become routine and need a home (then the owner decides between Downloads, a branch per proof, or files in the pull request); a check needs something the tool cannot do (several pages, uploads, touch); or workout's kit shows the contract's `verify` part does not fit a server-backed app.

## 2026-12-08 · In a fix, the screen stays on a note that is still sounding; what counts is unchanged
- Decided by: the orchestrating session, on the owner's behalf, after an agent session could not reproduce a logged miss. The owner, on #39 on 2026-11-22, after trying the build of that day with a violin: "The fix progression moves between note quickly so that playing one note correctly immediately switches to the next on the screen but the note I am playing isn't finished so it marks it incorrect and starts over". Asked on 2026-12-08 whether they saw a ✗ line with the dots emptied (a logged miss) or only the tuner and the card (A), the owner answered: "I don’t remember. Let’s do A and ai can re evaluate".
- What was found: scripted audio played seven ways (both notes held, slurred, a short first note, a short stop, there and back, and back and forth without stopping, bowed and slurred) never logged a miss for a correct note and never emptied a set, on the build the owner tried (`00a5f44`) or on `befbfec`. The count was right. The screen was not: (1) the first note of a progression is accepted after about 0.2 s and the target is judged about 0.3 s after it starts, and each time the card moved to the next note at once while the accepted note was still sounding; (2) the tuner then read the sounding note against that next note, which for notes a semitone apart (29% of the pairs the app can offer) showed a correct note as "−95¢, Flat" in red; (3) anything played before the 0.3 s of quiet was ignored without a word.
- Decision: the screen follows the note being played (`Fix.showing`). A note that was accepted stays on the card, with the tuner reading against it, for as long as it still sounds: the first note until the player leaves it, the target until the bow stops. After a clean try the panel says "That one is counted. Stop the bow: the next try starts after a moment of quiet", and when the player plays on before that quiet it says "Not listening yet". Nothing that is scored changes: when a note is accepted, where a repetition is judged (the touchdown, 2026-11-24 below), the quiet gap and the wrong-note rule are as they were. `demo/test/fix-mode.mjs` check 13 fails on `befbfec` and passes here; `demo/test/fix-held.mjs` keeps the seven ways of playing as a guard on the count.
- Rejected: judging the target later, or over a longer stretch, so that a note "isn't finished" when it is judged — it would undo the touchdown rule, and nothing showed the early judgement giving a wrong result. Dropping "a wrong note on the way" inside a progression — a guess at a cause that was not reproduced, and it weakens a check. Letting a new try start without the 0.3 s of quiet when the first note is heard again — plausible (the first note cannot be the tail of the target), but it changes what counts, which the owner has not asked for. Waiting for the owner's practice log from that day — the preview they used was removed on 2026-11-25 with its data.
- Revisit if: the owner sees a ✗ line and emptied dots for a note they played correctly. Then the practice log's `fixes` section for that session says why, repetition by repetition (`wrongNote`: something else was heard on the way; `slideCents`: it moved after touching down; only `cents`: where it touched down), and the fix belongs to that cause.

## 2026-12-08 · How many clean tries in a row fill a Fix set is a setting
- Decided by: the owner, on #39 on 2026-11-22: "The number of tries in a row to be successful should be a setting that is configurable." The default and where it is stored: the orchestrating session, on the owner's behalf. The range, the control and what a change does to a running fix: an agent session, on the owner's behalf.
- Decision: `DB.settings.fixSet`, a whole number from 1 to 10, default 3 (Gebrian's number). It lives with the app's other settings, which stay on the device and are not synced. The control is a − / + pair in the Fix panel, labelled "Clean tries in a row". A running fix follows a change at once: finished sets stay finished, the clean tries of the current set are kept, and a set is only ever filled by a clean try. Each fix record carries the number it was played with (`set`; `cleanInARow` in the practice log, 3 for records from before the setting). The two sets, the 10-second break and the break after three misses in a row are unchanged.
- Rejected: syncing this one setting — every other setting is per device (`sync.js` `LOCAL_ONLY`), and a single synced one would need its own merge rule. A control on the Settings side of the Practice tab — the number only matters during a fix, and the owner asked for it while looking at the Fix panel. A choice of three fixed values (3, 5, 10) — no reason to rule out 2 or 4, and a stepper is the same two taps. A range above 10 — twenty dots no longer fit the panel on a phone, and a set that long is a different exercise from microbreaks. Applying a change only to the next fix — the owner would have to stop and start again to see it. Completing a set when the number is lowered to the count already played — a set would end without a note being played.
- Revisit if: the owner wants the number per drill or per note, wants the number of sets or the break length to be settings too, or wants settings to follow them across devices.

## 2026-11-28 · The staff is drawn by the app, with Bravura glyph outlines
- Decided by: an agent session, on the owner's behalf (the owner asked to see the notes in sheet music while playing scales, to practise reading)
- Decision: `staff.js` draws the staff, key signature, accidentals and noteheads as inline SVG. The treble clef, accidentals and notehead are glyph outlines from the Bravura font (SIL Open Font License 1.1), taken from VexFlow 4.2.5's `src/fonts/bravura_glyphs.ts`. Pitch only: no stems, no barlines; accidentals are shown on every note that differs from the key signature, with courtesy accidentals when a line or space returns to it.
- Rejected: VexFlow or abcjs as a dependency — the app is plain files with no build step and works offline; a notation library is hundreds of KB to draw one line of noteheads. The Unicode 𝄞 and ♯/♭ characters — whether and how they render depends on the device's fonts. Stems and note values — most drills have no written rhythm, and quarter notes would claim one; rhythm drills already show their rhythm in the lanes. Barlines with standard carry-through accidentals — without a real meter they'd be arbitrary, and a missing sharp on the way down is the kind of thing a sight-reader trips on.
- Revisit if: the staff needs real rhythm (stems, beams, ties, rests) — then a notation library earns its weight.

---

## 2026-11-24 · Fix repetitions are judged from the touchdown, before the owner's try
- Decided by: the owner's merged decision for #44 ("Fix mode's clean-repetition check should use `Landing.placeTry` once both are merged"); the timing, in #39 before the owner's try, by the orchestrating session on the owner's behalf (reversible)
- Decision: a Fix this note / Fix this progression repetition is judged like a Place try (`Landing.placeTry`, from the target's onset; in a progression, after the approach note): clean when where it touched down is within the drill's tolerance, it isn't then slid or adjusted 15¢ or more, and no wrong note came first. A finger that lands off and slides in is a miss, and the slide is logged with the repetition (`s`, `slideCents` in the practice log). After a shift, the repetition is judged by its steady pitch, as #44 does for runs (a shift's own slide is expected). `fix.js` stays pure: the app passes the judge in.
- Rejected: doing it as a follow-up after #39 merges — the owner's try would test a Fix check about to change, and in between the Watch line (which since #44 counts a slid note where it touched down) and Fix would disagree about a slid landing.
- Revisit if: the owner's try shows clean placements counted as slides (the 15¢ and 80 ms are #44's starting defaults), or shift progressions that slide after settling go uncounted.

## 2026-11-24 · Score where the finger touched down; Place mode; coaching by context
- Decided by: the owner asked for it ("I'm often adjusting my fingers… we need a mechanism to practice landing it cleanly", and coach notes for descending vs ascending, after shifting, and after accidentals like F on the E string that move the hand); the details by an agent session, on the owner's behalf (reversible)
- Decision: (1) Flow, Tempo and Lock-in score a note's touchdown (median of its first ~80 ms) when the steady pitch is 15¢ or more away from it, and Flow also flags a 15¢+ adjustment toward in tune while the note is held; shifts and wrong notes only count the held adjustment. Corrections are marked ↝, counted in the coach's notes and kept in the practice log (`fixCents`). (2) A new **Place** mode: stop, place, bow; a try that's off, slid or wrong stays on the note until a clean placement after a ¼ s lift; the first try is scored; it plays the note after two misses; it doesn't count toward the Path. (3) Coach's notes, the practice log and the Piece tab compare the notes after a frame change (accidental, moved finger, 4x) with the same notes in the same direction elsewhere, split shift landings from the notes after them, and compare the same notes up against down (leaving out notes after a frame change). Thresholds are starting defaults in `landing.js` and `contextTips`.
- Rejected: keeping the steady-window score and only reporting slides — the "Why it works" card already promised "where your finger lands before you adjust it", and the 220 ms steady window hears a quick fix as the corrected pitch (checked in `test/landing.test.js`), so medals rewarded exactly the habit the owner wants gone. Failing every slid note outright — the touchdown already fails it when it landed outside the target, and a small in-target settle shouldn't cost the note. Making Lock-in lift-and-place — Lock-in's job is finding the note, and changing it would change every existing Lock-in history; Place sits next to it instead. Comparing notes after an accidental with the run's average — the 4x stretch at the top of a scale is always followed by descending notes, so it would blame the stretch for the descending tendency; same spot and same direction avoids that and says nothing when there's no comparison. Extending Fix this note (#39) instead — it works one note or move with microbreaks; landing cleanly is needed across whole drills. Fix mode's clean-repetition check should use `Landing.placeTry` once both are merged.
- Revisit if: real playing shows slides flagged on clean notes (raise the 15¢ or widen the 80 ms), Place's ¼ s quiet is too short to register a lift on some mics, or the context notes fire on too few runs to matter (lower their minimums) or on noise.

## 2026-11-21 · Watch-out notes are built: the Watch line, Fix this note and Fix this progression
- Decided by: the owner ("Promote", 2026-11-21, after round 2's video and preview of prototype #24; the iterate before it: "Research Molly Gebrian's method of repetition to reinforce the correct muscle memory. It should be a "fix this note" or "fix this progression" mode."); the build details by the build session, on the owner's behalf
- Decision: built fresh from `main` against proposal #27's ten acceptance criteria. The rules and thresholds, the set/break/miss state machine and the panel's wording come from the prototype; the logic moved out of `index.html` into `fix.js` (pure, tested in Node like `practicelog.js`). Changes from the prototype:
  - hands-free start is off during a fix (holding the drill's first note could start a run mid-fix);
  - a wrong note followed by quiet is a miss at once, instead of waiting for the next landing;
  - a shift only counts as one between two stopped notes when choosing the progression's approach note;
  - each fix keeps every repetition's cents and wrong note, for telling false misses from real ones;
  - the panel's Stop button keeps working while the break counts down (the countdown no longer redraws it).
  The fix works in Path and Free practice alike: it reads the per-spot note history, not the path.
- Rejected: merging or cherry-picking prototype #24 — a prototype is throwaway (Promote rule). Serial practice across several flagged spots (Gebrian's tick marks) — the Watch line flags one note; a later "fix my spots" could add it.
- Revisit if: the owner's real try with a violin shows false misses emptying sets (the brief's strongest objection): first look at the logged cents, then consider a wider capture or a second listen before a miss counts.

## 2026-11-21 · Fix entries sync record by record
- Decided by: the build session, on the owner's behalf (reversible)
- Decision: `DB.fixes` is a flat list, newest first, each entry with `t` (its id), kept 90 days and at most 200 (`fix.js`; `sync.js` caps it at 200 too). Sync merges it record by record, so fixes done on two devices are both kept, and "Fixed N× today" counts both.
- Rejected: the prototype's object of lists without ids — sync merges plain lists as "this device wins", so fixes on the other device were lost. Keeping fixes on one device (`LOCAL_ONLY`) — the count of today's fixes and the practice-log export would differ by device, and the progress file would leave them out.
- Revisit if: the list grows large enough to matter in the synced document.

## 2026-11-21 · Fix repetitions stay out of the note history
- Decided by: the owner's acceptance criterion 9 ("Fix repetitions are logged apart from the note history, XP and the path"); the reasoning recorded by the build session
- Decision: a fix never writes `DB.notes`, XP, medals, the path, the per-drill reports or the practice log's runs. It writes only its own `DB.fixes` entry.
- Why: the Watch line is a test of real playing. Fix repetitions are the note in isolation, after a cue, often after a break; counting them would pull the note's average in after one good fix and hide the habit the drill still shows. Keeping them apart leaves the next real runs as the measure of whether the fix carried over, and lets XP and medals keep meaning drills passed.
- Rejected: counting clean fix repetitions toward the note history — it would let the Watch line clear itself without a real run.
- Revisit if: the owner wants fixes to count toward the day's goal or streak (they don't now).

## 2026-11-20 · A scheduled scout run asks first and can take a focus area
- Decided by: the owner ("scout should ask me before it runs. I'd love to be able to assign it a focus area"); the "keep" rule by the scout session, on the owner's behalf (reversible)
- Decision: a scheduled run starts by asking (`go`, `go: <focus area>`, `go: <focus area> keep`, `skip`) and does nothing until the owner replies. A focus steers the research for that run only; non-goals, decisions and caps still apply, and a thin focus area yields fewer proposals, not padding. `keep` adds the focus in the owner's words as the one `Focus (owner, kept <date>)` line of `scout/brief.md`'s favour list, through the decisions pull request. See `scout/run.md` → Scheduled mode.
- Rejected: keeping a focus only in the routine's prompt — the repository and every other run would not see it, and changing it would mean editing the routine. A separate focus file — the brief's favour list already steers ranking, and one place is easier to read. Several kept focuses at once — they would add up to no focus; a new `keep` replaces the old one.
- Revisit if: the owner wants more than one standing focus, or answers the ask so rarely that runs never happen.

## 2026-11-20 · The prototype cleanup job also runs on every push to main, and the flow starts it itself
- Decided by: the orchestrating session, on the owner's behalf (eklavyamirani/app-platform records 0063, 0066 and 0067; reversible)
- Decision: `.github/workflows/preview-cleanup.yml` also runs on `push` to `main`; the 30-minute schedule and `workflow_dispatch` stay, but the schedule is best effort. The session working on a prototype starts the job once with `gh workflow run preview-cleanup.yml -R eklavyamirani/violin-practice-system --ref main` after its preview goes live and after it is discarded or closed (app-platform `docs/v2/product-scout.md`). The job also reads the default branch from the API when the event does not carry it, so its "commit is on main" check for images never runs against an empty name.
- Rejected: relying on the schedule alone — GitHub started none of the runs at 06:41, 08:41, 10:11 or 10:41 UTC on 2026-11-20, so nothing was recorded or cleaned up without a manual start. A token from the platform repository to start the job here — a long-lived cross-repository credential. `pull_request` or `pull_request_target` triggers — a write-capable job started from pull requests on a public repository.
- Revisit if: GitHub's scheduled runs become reliable here, or a push to `main` starts the job often enough to matter.

## 2026-11-20 · Scheduled scout runs file nothing before triage
- Decided by: the orchestrating session, on the owner's behalf (reversible; within the owner's rule that agents act only on the owner's yes in a session)
- Decision: a scout run, scheduled or not, files no issues by itself (`scout/run.md` "Filing mode: drafts first"). After the owner's reply, the run's own session files the approved proposals with `status: approved` and a `Decision:` comment, and opens the `Scout: record decisions <date>` pull request. Where and how often runs are scheduled is still with the owner (eklavyamirani/app-platform#89).
- Rejected: filing every draft as `status: proposed` before triage — public issues for ideas the owner has not seen, and noise for the TTL to expire.
- Revisit if: the owner asks to see proposals as issues before triage (switch the filing mode line in `scout/run.md`).

## 2026-11-20 · A draft that looks like a rejected or parked idea must say what it revisits
- Decided by: the orchestrating session, on the owner's behalf (reversible)
- Decision: drafts carry `revisits` (`null`, or the decision id and what changed). `node scout/proposal.js validate` fails a draft whose title roughly matches a rejected or parked title in `scout/decisions.md` unless `revisits` names that decision, and `node scout/proposal.js triage` renders the owner's message with a "Previously:" line for every proposal.
- Rejected: the prompt alone (`scout/run.md` asking the scout to read the history) — nothing checked it, so nothing stopped a repeat. Exact title matching — a reworded repeat would pass. Judging similarity by problem text or an AI check — heavier, and the owner sees every revisit in the message anyway.
- Revisit if: the rough title match lets a repeat through, or flags so many different ideas that `revisits` becomes boilerplate.

## 2026-11-20 · The demo runner's upload host has a default in this repository
- Decided by: the orchestrating session, on the owner's behalf (reversible)
- Decision: `demo/runner/publish.mjs` keeps a default upload host, so a session only needs the token to publish a demo. `DEMO_UPLOAD_HOST` overrides it. The token is never in the repository; it comes from the environment or a file on the recording machine.
- Rejected: taking the host only from the environment — the name was already public in the pull request that added it, the platform's domain is already named in this repository's cleanup job, and the host accepts nothing without the token. Keeping the publish step out of this public repository — every app's recorder would then need a private companion to finish a demo.
- Revisit if: requests from strangers to the upload host become noise for the owner, who is told about every request to it.

## 2026-11-20 · The demo kit contract covers server-backed apps
- Decided by: the workout demo kit session's findings (eklavyamirani/workout-app#46), accepted by the orchestrating session on the owner's behalf
- Decision: `demo/CONTRACT.md` now lets a kit start a database and API with the app's own local-development tooling (isolated per session, on loopback, nothing left running after `close()`, a stop command for leftovers), load data through the app's own data path (browser storage, or the server's seed, ideally the preview fixture), and run a stand-in sign-in service that only that session's API trusts, for fixture users only. A seed the app's tests already cover counts as the app's own code; fixed preview dates are fine when the walkthrough doesn't need recent ones. Each kit lists what it needs on the machine and how long its first and later starts take. Violin's kit is unchanged and still conforms.
- Rejected: keeping the violin-shaped wording (in-process only, browser storage, no sign-in at all) — it would make every server-backed app's kit a contract violation, although workout's kit keeps the same guarantees (isolated, nothing left running, no real credential, no change to app code).
- Revisit if: a kit needs something on the platform or a real account to record, or the runner moves to its own repository (planned when a third app needs it or it next changes for both apps; until then each app keeps a copy with a drift check).

## 2026-11-20 · A prototype's preview gets the demo kit's made-up practice history on one tap
- Decided by: the prototype-flow session, on the owner's behalf (app-platform record 0066; reversible)
- Decision: `node demo/kit/preview-seed.mjs` puts the fixture and a loader page into a prototype branch's image, served at `/__demo/load.html`; the page loads it into the browser after one tap and refuses on any address that is not a preview or local. The script refuses on `main`.
- Rejected: seeding the preview's database — progress is stored per signed-in person, so a seed would need the owner's identity in this public repository. Having the owner download production progress and load it in the preview — three taps across two sites on a phone, every round (it still works as an alternative). Shipping the loader on `main` — a release would carry a page that overwrites progress, with only the address check in the way.
- Revisit if: a preview needs data a browser can't hold (server-side features), or the made-up history misleads the owner about a feature.

## 2026-11-20 · The prototype cleanup job runs every 30 minutes and also cleans up discarded prototypes
- Superseded in part (2026-11-20, entry above): the schedule turned out to be best effort; the job also runs on every push to `main`, and the session starts it after a preview goes live and after a discard.
- Decided by: the prototype-flow session, on the owner's behalf (app-platform record 0066; reversible)
- Decision: the job runs at :11 and :41, so a live preview is recorded as a deployment on its pull request within half an hour, long before its three-day expiry. A prototype pull request labelled `prototype: discarded` whose preview is gone is cleaned up even without a recorded deployment.
- Rejected: dispatching the job by hand after each preview goes live — what the first run needed, a manual step every round. A token from the platform repository to notify this one — a long-lived cross-repository credential. Running the job on the `labeled` pull request event — a write-capable job triggered from pull requests on a public repository, for a gain of minutes.
- Revisit if: scheduled runs here start costing money, or the job closes a pull request the owner did not discard.

## 2026-11-19 · The watch-out notes prototype goes to a preview before any promote decision
- Decided by: the owner ("I like the demo. We should deploy it to a preview deployment.")
- Decision: the prototype (PR #24, label `prototype`) is deployed as a preview that expires after three days, so the owner can try it by hand. Promote, iterate or discard is decided after that.
- Rejected: deciding from the video alone — the owner wanted to try it. Merging the prototype — a prototype is never merged; a promoted idea gets a proper build from its acceptance criteria.
- Revisit if: trying previews by hand turns out not to change decisions made from the video.

## 2026-11-19 · Demo narration on the two 5-second sections stays short
- Decided by: the owner ("We can keep the voice and the 5s sections for now. I can revisit it later as needed.")
- Decision: five seconds fits about 14 spoken words, so the problem card speaks only the title and the reason card only its first clause; the cards show the full text.
- Rejected: an optional short spoken line in each proposal — it changes the proposal record for every app; kept as the next step if the narration feels thin. Lengthening those sections — it breaks the fixed 60 seconds, which exists so that polish does not vary between ideas.
- Revisit if: the owner finds the narration too thin after more demos.

## 2026-11-19 · Demo voice: the built-in macOS voice
- Decided by: the owner (same answer as above)
- Decision: narration uses the free built-in macOS voice (`say`, Samantha).
- Rejected: a free Premium macOS voice — better sounding and recommended by the session that built the runner, but the owner chose to keep the current one for now; it needs no code change later (`DEMO_VOICE`). A paid text-to-speech service — costs money and needs an API key.
- Revisit if: demos are recorded on a machine that is not a Mac (the fallbacks there are untested), or the voice gets in the way of judging a demo.

## 2026-11-19 · Demos are recorded against the app running in the development session
- Decided by: the owner ("Demo is recorded against the session.")
- Decision: the recorder starts the app in the session with a synthetic fixture and records that. Nothing for recording runs on the platform.
- Rejected: recording against the deployed preview — the preview sits behind passkey sign-ins, so a recorder would need a robot sign-in credential. Recording on the platform itself — it would add load there for something a development machine does well.
- Revisit if: a bug that only shows on the deployed app slips past a demo.

## 2026-11-19 · Scripted audio is fed to the page directly
- Decided by: the demo runner session, on the owner's behalf
- Decision: for audio features, the recorder gives the scripted audio to the page itself; the app's own analysis code runs unchanged on it.
- Rejected: Chromium's fake microphone flags — still supported in a walkthrough, but they hang in headless Chromium on macOS. The `?sim` tone simulator alone — enough for simple tones, not for a recorded passage with deliberate mistakes.
- Revisit if: the fake microphone flags work headless on the machine that records, or a feature needs the browser's real capture path.

## 2026-11-19 · Proposals are public issues in this repository
- Decided by: the owner ("Public to start with")
- Decision: scout proposals are filed as issues here through the proposal form, with status as labels. The first run's five drafts, including the parked and the rejected one, stay in the repository ("Its fine.").
- Rejected: a private repository for proposals — it would keep ideas and competitor research out of view, but the owner chose to start in public. Dropping the rejected draft from the first run — the decision history refers to it.
- Revisit if: a proposal needs evidence that should not be public.

## 2026-11-19 · Triage decisions are written back by pull request
- Decided by: the owner ("PR. They can then complete the PRs or let you.")
- Decision: a session that records a triage decision in `scout/decisions.md` does it in a pull request, which it may merge itself or leave to the orchestrating session.
- Rejected: committing straight to `main` — the recommendation of the session that built the scout, because the file is documentation only; the owner preferred a pull request.
- Revisit if: the pull requests become noise for a one-line change.

## 2026-11-19 · The scout does not use the Reddit API
- Decided by: the owner ("Reddit api is not feasible.")
- Decision: Reddit content reaches the scout only when the owner pastes a thread into a session.
- Rejected: registering a Reddit app and requesting API access on the owner's account — not feasible for the owner.
- Revisit if: Reddit access becomes practical, with terms that have actually been read.

## 2026-11-19 · Prototype pull requests are cleaned up by a job in this repository
- Decided by: the preview lifecycle session, on the owner's behalf; the owner approved unattended cleanup with notification through GitHub
- Decision: `.github/workflows/preview-cleanup.yml` acts only on open pull requests labelled `prototype`. Once such a pull request's preview is gone, it closes the pull request and deletes its branch and its images. Ordinary pull requests are never touched.
- Rejected: having the platform's repository close pull requests here — a workflow in one repository has no write access to another, by design. Leaving prototype pull requests open — they would pile up, and prototypes are disposable by default.
- Revisit if: the job ever closes a pull request whose preview was only briefly unreachable.

## 2026-11-19 · This file
- Decided by: the orchestrating session, on the owner's instruction ("add the decision and the alternatives rejected with reasoning to the running decisions file in corresponding repos")
- Decision: this repository had no running decisions file, so this one was started at the root, as a single file with newest entries first.
- Rejected: numbered records in `docs/decisions/` as the platform repository uses — more structure than a small app needs today. Putting these in `scout/decisions.md` — that file is the product triage history the scout reads, and mixing engineering decisions into it would steer the scout with the wrong material.
- Revisit if: the file grows past what is comfortable to read in one pass.
