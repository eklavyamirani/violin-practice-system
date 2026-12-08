# Proof for the verification tool (#46)

These files were made on 2026-12-08 (21:00 UTC) with `node demo/runner/verify.mjs` at commit `726b93a` of the
branch `claude/verify-tool`, against the app of that checkout (main `84c54dc` plus the tool) with the demo
kit's made-up practice history and scripted, violin-like audio. No script was written for it: the commands
are the worked example in `demo/VERIFY.md`, and `actions.jsonl` is the tool's own log of them.

| File | What it shows |
|---|---|
| `watch-line-and-fix.mp4` | 39 s, with the scripted audio on the sound track: the Watch line; Fix this progression E4 → F♯4 with both notes held; "Clean tries in a row" changed from 3 to 2 during the break; set 2 filled by two clean tries. |
| `1-watch-line.png` … `4-done.png` | Screenshots taken during the recording. |
| `watch-line.json` | `eval @watch`: the Watch line's text, the note it names and its buttons. |
| `screen-every-frame.json` | `watch stop`: the note card, the tuner and the panel's instruction on every animation frame of the fix (1907 frames, 40 changes). |
| `fix-after-set-1.json`, `fix-done.json` | `eval @fix` after set 1 (3 tries, 3 clean) and when done (2 sets, 5 clean, 0 misses, sets of 2). |
| `progress-before.json`, `progress-after.json` | `eval @progress`: the same fingerprint before and after, one more fix in the log. |
| `actions.jsonl` | Every subcommand the session ran, with UTC times and results. |

This branch holds nothing else and can be deleted once the pull request is merged or closed.
