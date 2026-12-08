# Proof for #52: in a fix's break and when it is done, the card's name and fingering are one note's

These files were made on 2026-12-08 (21:34 UTC) with `node demo/runner/verify.mjs` at commit `3dea682` of the
branch `claude/fix-card-fingering` (pull request #54), against the app of that checkout with the demo kit's
made-up practice history and scripted, violin-like audio. No script was written for it: `actions.jsonl` is the
tool's own log of the subcommands that were run.

What was played: Fix this progression E4 → F♯4. The last F♯ of each set is held for 4 s, so it still sounds as
the break begins and as the fix says "Done for now"; then 2.5 s of silence; then an A4, which is not a note of
the fix.

| File | What it shows |
|---|---|
| `fix-card-and-fingering.mp4` | 36 s, with the scripted audio on the sound track. Captions at the top say what each part shows. |
| `1-break-note-still-sounding.png` | Break, F♯4 still sounding: the card is F♯ over "D string · finger 2". On main it was F♯ over "finger 1". |
| `2-break-silence.png` | Break, silence: E over "D string · finger 1", the first note of the next try. |
| `3-break-another-note.png` | Break, A4 played: the card stays E over finger 1; the tuner says "Hearing A4". |
| `4-done-note-still-sounding.png`, `5-done-silence.png`, `6-done-another-note.png` | "Done for now": F♯ over "D string · finger 2" in all three. |
| `card-every-frame-break-and-done.json` | `watch stop` of `@screen`, kept only in the break and when done: the card, the fingering, the tuner and the note heard on every animation frame (1175 frames, 27 changes). The card and the fingering are E4 with finger 1 or F♯4 with finger 2 in every one. |
| `fix-card-and-fingering.json` | The recording's own report: every subcommand with its time in the video, and the notes played. |
| `actions.jsonl` | Every subcommand the session ran, with UTC times and results. |

This branch holds nothing else and can be deleted once the pull request is merged or closed.
