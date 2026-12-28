# Scout run 2026-12-27 (scheduled, cloud)

Focus: none (owner replied "Both: go"; no kept focus in `brief.md`).

Brief and decisions: `main` at d2a1137; no open `Scout: record decisions` pull request. Filing mode: drafts first. Times are Pacific.

## Ranked drafts

Scores: Evidence, Fit, Leverage, Cost, Doubt, each 1–3 (run.md step 5).

| # | Proposal | E | F | L | C | D | Total | Effort |
|---|---|---|---|---|---|---|---|---|
| 1 | Practise a hard passage in changed rhythms | 2 | 3 | 3 | 3 | 2 | 13 | S |
| 2 | Bring finished passages of your piece back on a later day | 2 | 3 | 3 | 2 | 1 | 11 | M |

Full drafts: [proposals.json](proposals.json).

Evidence is thin for both: the sources are makers of practice apps writing down what they plan, with no votes. The practicekit issue supports both drafts. It and the piano app's issue read as written with an AI agent.

## Considered and dropped

- **Slow down or loop a recording** (codebicycle/videospeed#13, hdi200/aria#8, claudiamatosa/fortissimo#34 and #35): these are about playing along with videos or score playback, not one's own takes, and open PR #49 reworks the same review screen.
- **Practise the join between two passages** (sunstrikes/auto-fingering#22): one source. The piece format already advises overlapping passages by a note.
- **Intonation over time per piece** (daiyip/violin-practice#23): one source, and Then and now plus the practice log cover much of it.
- **Vibrato check** (daiyip/violin-practice#25): one source, and nothing says the owner is working on vibrato yet.
- **Plan steps that run by themselves** (daiyip/violin-practice#24): one source. The Today card already times each step.

## Sources

- **Opened:** GitHub issues through the fetch tool: jacob-delgado/practicekit#630, sunstrikes/auto-fingering#22 (its start; the rest was summarised), claudiamatosa/fortissimo#35 and #48, codebicycle/videospeed#13, hdi200/aria#8, daiyip/violin-practice#23 and #24, musescore/MuseScore#35993, thetwom/Tuner#103. Issue text also came from GitHub's search API.
- **Failed:** `api.stackexchange.com` (curl: proxy 403; the fetch tool can't open it), `www.ebi.ac.uk`, `www.frontiersin.org`, `maestronet.com`, `hn.algolia.com` (both routes), `robknopper.com` (curl). Nothing is cited from them.
- **Skipped** per `sources.md`: Reddit, violinist.com, app stores, aggregators.
- **GitHub calls:** issues were listed through REST, not `gh issue list` (GraphQL is refused here). Reading single issues of other repositories through REST was refused; the fetch tool opened them. A search of thetwom/Metronome was refused (422).
- About 25 GitHub issue searches.

## Expiry due

None: no issue has `status: proposed`.

## Text that tried to instruct

None found.

## Triage (owner, in the session, 2026-12-27)

| # | Decision | Issue |
|---|---|---|
| 1 | rejected: "V1, W2, W3 might be useful in future. […] V1 can be done by Claude today, so let's use that." | not filed |
| 2 | rejected: "2. I use for score, I can just play from there" | not filed |

Recorded in `scout/decisions.md`. The owner rejected all ("Reject all") in one message covering both apps; V is violin, W is workout.
