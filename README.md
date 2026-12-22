# Fingerboard Coach

**A practice app that listens to my violin, and an agent that turns what it hears into the next drill. Then the app measures whether the drill worked.**

[**Try it**](https://github.ekkylab.uk/violin-practice-system/) (runs in the browser, no account) · [Try it without a violin](https://github.ekkylab.uk/violin-practice-system/?sim) · [Guide](docs/guide.md) · [Decisions](DECISIONS.md) · [Development](docs/development.md)

<p align="center">
<img src="docs/media/loop.gif" width="320" alt="The loop on a phone: a scale is played and F sharp lands 32 cents sharp, the coach's notes name it, a drill for it is imported and practised, and the same scale again shows F sharp went from 32 cents sharp to 5 cents sharp">
</p>
<p align="center"><sub>The app is real, the playing is scripted: synthesized audio with a deliberate mistake, so the clip can be reproduced.</sub></p>

## The problem

I'm an adult learning the violin. I have one lesson a week and practise alone in between. My teacher hears a high 2nd finger straight away. At home I'd notice something was off, but not which note, which way or by how much, and then spend the week repeating the mistake.

A tuner tells you about one note. I wanted something that finds the habit, gives me practice for it, and checks whether that practice helped.

## The loop

```mermaid
flowchart LR
  P["I play"] --> M["App scores each note<br/>cents, timing, landing"]
  M --> C["Coach's notes<br/>and practice log"]
  C -->|"MCP or copy/paste"| A["Claude finds the pattern<br/>and designs a drill"]
  A -->|"validated by the app"| D["Drill or practice plan"]
  D --> P
  M -.->|"target notes before and after the drill"| C
```

1. **Measure.** The app names the note, the finger, the direction and the distance: *"F♯4 (D string, finger 2, 1st) lands 32¢ sharp every time, about 4.7 mm too far toward the bridge."*
2. **Design.** Claude reads the practice log and writes a drill for that problem.
3. **Check.** The log compares the drill's target notes before and after it was added, across all my practice. That feeds the next drill.

## How it grew

It started as a scale trainer, because I hadn't developed the ear for notes in 3rd and 5th position. Everything after that came from getting stuck while practising.

| Where I got stuck | What I built |
|---|---|
| I couldn't hear whether 3rd and 5th position notes were in tune | Scales scored note by note, in cents |
| Dotted rhythms and long notes went wrong in a real piece | Rhythm drills made from its passages |
| One drill's report couldn't show habits across a week | A 90-day practice log, with patterns across drills |
| I slid into tune after landing, and the app scored it as correct | Scoring where the finger first touches down |
| Moving reports and drills to and from Claude by hand | An MCP connector: Claude reads practice and adds drills |
| Drills improved, but the goal was music | The piece I'm learning is now the home view |

## Product decisions

- **The app measures and the agent designs.** Scoring is plain code, so the same playing gets the same score. Claude works on top of those numbers, and the app validates everything it writes. If a drill is invalid, nothing is saved.
- **Progress has to mean I got better.** The log once compared in-tune rates against each run's own target. When the target tightened from ±25¢ to ±15¢, identical playing read as "worse". Trends now use one fixed yardstick.
- **Recordings stay on the device.** Practice data syncs only if you sign in on a hosted copy. Audio never does.
- **Say what's evidence and what's a guess.** Each practice rule [names its source](docs/references.md) and how strong it is, or says it's my own default.

[DECISIONS.md](DECISIONS.md) has the rest, with what was rejected and what would change the answer.

## How it's built

**The app** is plain JavaScript with no build step and no runtime dependencies. Pitch detection, scoring and coaching run in the browser and work offline.

**The hosted copy** adds sign-in, sync across devices and the [MCP connector](mcp/). It runs on an app platform I built on Azure, shared with my other apps. The platform's repository is private for security. This one shows the app's side of the contract:

- CI builds the images and signs their provenance, with [no cloud credentials here](.github/workflows/platform-images.yml).
- An image runs only after I promote it.
- A pull request can get its own preview with a separate database, [cleaned up automatically](.github/workflows/preview-cleanup.yml).
- Each person's data is one row, protected by [row-level security](db/migrations/0001-state.sql).

**The code is written with Claude Code.** I decide what to build, what to reject and when it's good enough. Agents implement it and record what they checked. The same kind of loop runs on the product:

- A [scout](scout/) researches what learners struggle with and proposes features, each with its strongest reason *not* to build. Of its first five proposals I approved three, parked one and rejected one.
- A [demo runner](demo/) turns a proposal into a 60-second narrated video, so I can judge it before it's built for real.

## Limits

- **One user so far.** The before/after comparison shows whether a note improved, not that the drill caused it.
- **I still start each round.** Nothing designs or schedules drills by itself.
- **Automated tests use synthesized audio.** Pitch detection is held to within 3¢ on those tones. A real violin in a noisy room is harder.
- **The tests run locally, not in CI yet.**

## Run it

```bash
python3 -m http.server 8765   # then open http://localhost:8765, or /?sim without a violin
```

Tests, file layout and microphone diagnostics are in [Development](docs/development.md).
