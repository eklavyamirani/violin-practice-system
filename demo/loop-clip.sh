#!/usr/bin/env bash
# Records docs/media/loop.gif, the README's clip: a run with a habit, the coach's notes, a drill for it, the same run again.
#
#   npm --prefix demo ci && demo/loop-clip.sh
#
# The playing is scripted unless you give it recordings (WAV) of a real violin. Each one starts on the drill's first note:
#   TAKE_BEFORE=before.wav TAKE_DRILL=drill.wav TAKE_AFTER=after.wav demo/loop-clip.sh
#   before, after: D E F♯ G A G F♯ E D on the D string (the drill on screen); drill: E F♯ E F♯ G F♯
# What the app says comes from the audio, so with real takes check the captions below still match it.
set -euo pipefail
cd "$(dirname "$0")/.."
export VERIFY_SESSION=loop-clip
OUT=demo/out/loop-clip GIF=docs/media/loop.gif
mkdir -p "$OUT"
v() { node demo/runner/verify.mjs "$@"; }
say() { v caption "$1" >/dev/null; }
take() { # take <wav or empty> <notes>
  if [ -n "$1" ]; then v audio play --file "$1"; else v audio play --notes "$2" --lead-in 0.6; fi
}
results() { v wait --for '!document.querySelector("#results").hidden' --timeout 20; }
trap 'v stop >/dev/null 2>&1 || true' EXIT

DRILL='{ "format": "fingerboard-coach/drill@1",
  "title": "Low 2nd finger: F♯ next to E",
  "key": "D major",
  "notes": [
    { "note": "E4", "string": "D", "finger": 1, "position": 1 },
    { "note": "F#4", "string": "D", "finger": 2, "position": 1 },
    { "note": "E4", "string": "D", "finger": 1, "position": 1 },
    { "note": "F#4", "string": "D", "finger": 2, "position": 1 },
    { "note": "G4", "string": "D", "finger": 3, "position": 1 },
    { "note": "F#4", "string": "D", "finger": 2, "position": 1 } ] }'

v start --viewport 390x700
v eval 'DB.settings.mode = "flow"; DB.settings.handsFree = false; applyConfig(); renderAll(); selectEx("n:pattern:1:23@asc_desc"); window.scrollTo(0, 0); 1'
v record start --max-seconds 120
say "1 · Play. It scores where every finger lands."
take "${TAKE_BEFORE:-}" "D4:0.6 E4+3:0.6 F#4+32:0.6 G4+2:0.6 A4-3:0.6 G4+1:0.6 F#4+32:0.6 E4-2:0.6 D4:0.6"
v click "#startBtn"
results
sleep 1.500
say "2 · The coach names the habit: which note, which way, how far."
v scroll "#resultsBox .tips"
sleep 4.000
v screenshot --out "$OUT/2-coach.png"
v read "#resultsBox" > "$OUT/before.txt"
v eval 'document.querySelector("#results").hidden = true; document.querySelector(`.tabs button[data-tab="drills"]`).click(); 1'
say "3 · Claude reads the run and writes a drill for it."
v eval "document.querySelector('#importText').value = $(node -p 'JSON.stringify(process.argv[1])' "$DRILL"); 1"
sleep 2.000
v click "#importBtn"
sleep 1.200
v eval 'selectEx(EXERCISES.find((e) => e.name.startsWith("Low 2nd finger")).id); document.querySelector(`.tabs button[data-tab="practice"]`).click(); window.scrollTo(0, 0); 1'
say "4 · Practise it, scored the same way."
take "${TAKE_DRILL:-}" "E4+2:0.6 F#4+9:0.6 E4:0.6 F#4+5:0.6 G4:0.6 F#4+4:0.6"
v click "#startBtn"
results
sleep 1.500
v eval 'document.querySelector("#results").hidden = true; selectEx("n:pattern:1:23@asc_desc"); window.scrollTo(0, 0); 1'
say "5 · Then the first run again: did it help?"
take "${TAKE_AFTER:-}" "D4:0.6 E4+3:0.6 F#4+6:0.6 G4+2:0.6 A4-3:0.6 G4+1:0.6 F#4+4:0.6 E4-2:0.6 D4:0.6"
v click "#startBtn"
results
sleep 4.500
v screenshot --out "$OUT/5-after.png"
v read "#resultsBox" > "$OUT/after.txt"
v record stop --out "$OUT/loop.mp4"
v console --errors
ffmpeg -v error -y -i "$OUT/loop.mp4" -vf "fps=10,scale=360:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" "$GIF"
ls -l "$GIF"
