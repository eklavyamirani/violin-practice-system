# Fingerboard Coach

**A practice app that listens to my violin, and an agent that turns what it hears into the next drill. Then the app measures whether the drill worked.**

[**Try it**](https://github.ekkylab.uk/violin-practice-system/) (runs in the browser, no account) · [Try it without a violin](https://github.ekkylab.uk/violin-practice-system/?sim) · [Guide](docs/guide.md) · [Decisions](DECISIONS.md) · [Development](docs/development.md)

<img src="docs/media/loop.gif" width="100%" alt="The loop in 15 seconds. A scale is played and two notes land sharp. Claude reads the practice log and finds one habit behind them: the 2nd finger lands about 30 cents sharp on two strings. It writes a drill, which appears in the app and is practised. The same scale again: F sharp went from 32 cents sharp to 5 cents.">

<sub>The app, the connector and Claude's session are real ([its transcript](demo/loop/agent-round.json)), with the waiting cut out. The playing is scripted: synthesized audio with a deliberate mistake.</sub>

## The problem

I'm an adult learning the violin. I have one lesson a week and practise alone in between. My teacher hears a high 2nd finger straight away. At home I'd notice something was off, but not which note, which way or by how much, and then spend the week repeating the mistake.

A tuner tells you about one note. I wanted something that finds the habit, gives me practice for it, and checks whether that practice helped.

The idea comes from a book: [*Learn Faster, Perform Better: A Musician's Guide to the Neuroscience of Practicing*](https://academic.oup.com/book/57630) by Molly Gebrian, a violist with a background in cognitive neuroscience. It treats practice as problem solving instead of playing things through: find the exact spot that goes wrong, work on it in short, focused repetitions with breaks, and use mistakes as information. This app is my attempt to do that when nobody else is in the room.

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
2. **Design.** Claude reads the practice log across drills, looks for the habit behind the mistakes, and writes a drill for it. In the clip, two sharp notes on two strings turn out to be one finger.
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

- **The app measures and the agent designs.** Scoring and the coach's notes are rules in plain code, so the same playing gets the same feedback. Claude works on top of those numbers, and the app validates everything it writes. If a drill is invalid, nothing is saved.
- **Progress has to mean I got better.** The log once compared in-tune rates against each run's own target. When the target tightened from ±25¢ to ±15¢, identical playing read as "worse". Trends now use one fixed yardstick.
- **Recordings are yours.** They stay on your device unless you sign in on a hosted copy. Signed in, they're also stored on the server, and the app opens them only for your account. Your practice runs are recorded only then, and each is deleted after 30 days unless you preserve it. Deleting a recording removes it from the app; encrypted backups drop it within about six months. The same goes for pages of sheet music. Claude has no access to either on the server.
- **Say what's evidence and what's a guess.** Each practice rule [names its source](docs/references.md) and how strong it is, or says it's my own default.

[DECISIONS.md](DECISIONS.md) has the rest, with what was rejected and what would change the answer.

## What it costs to run

A language model is used for one step only: finding the pattern and designing the practice.

| Part | How it runs | Cost |
|---|---|---|
| Listening, scoring, coach's notes, progress | Plain code in the browser, no model | $0 per run |
| Public copy | Static files on GitHub Pages | $0 |
| One round with Claude | In your own Claude account; the app has no API key | About $0.10 at API prices |
| Hosted copy: sync and connector (optional) | The Azure platform below, shared with my other apps | The only server to pay for |

The $0.10 is one measured round, the one in the clip: 8 seconds, 48,000 tokens read and 1,000 written. A longer practice history costs more. I can play a hundred runs, get notes on every one, and pay for a model only when I ask what to work on next.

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
