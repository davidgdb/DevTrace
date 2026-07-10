# Product Hunt launch

## Name
DevTrace

## Tagline (≤60 chars)
```
Know what your AI code actually costs you
```
(42 chars)

Alternate:
```
See how much of your AI-generated code survives
```
(48 chars)

## Description

DevTrace is a local-first CLI that scans your git history and tells you what share of your codebase is AI-authored — and how much of it actually survived.

Run `devtrace init` and it retro-scans your last 90 days of commits in seconds: AI vs human commit share, what fraction of AI-generated lines are still alive at HEAD, honest 30-day windowed survival (no faked numbers for commits still inside the window), and a per-tool breakdown (Claude, Cursor, and anything else that leaves a commit trailer).

Detection is trailer-first and tiered by confidence, and it says so out loud: commit trailers are treated as fact, an optional Claude Code hook is observed-but-not-vendor-attested, and everything else is a weak heuristic capped at 0.5 confidence and labeled `unknown-ai` — never presented as certainty. Tools without a trailer (Copilot in most default configs) are mostly invisible to this approach, and that limitation is documented rather than hidden.

Output: a self-contained HTML report, a shareable SVG scorecard, a weekly digest, and CSV export. Everything runs on your machine — no account, no telemetry, no network calls, nothing leaves your disk unless you explicitly export it. MIT licensed, zero runtime dependencies.

## First comment from maker (David)

Hey — maker here.

I built this because I kept having the same unresolved argument with myself: how much of what Claude/Cursor generates for me actually sticks around versus getting rewritten a few days later? I had a vibe, not a number.

`devtrace init` answers it from data you already have — it retro-scans your existing git history instead of making you wait weeks for a forward-capture hook to accumulate data, so you get the reveal in seconds, not days.

The thing I most want feedback on: the detection methodology. It's tiered by confidence and I tried hard not to oversell what git-history analysis can actually see — trailers are fact, the Claude Code hook is observed, heuristics are capped and labeled as weak. If you run it and the tier-3 heuristic misfires on your history (rebases, squashes, amends, vendored drops are the known soft spots), I want to hear about it.

100% local, MIT, zero dependencies — no account needed to try it. Would love your survival number if you run it.

## Gallery image concepts (3)

1. **The reveal box.** A terminal-style screenshot/mockup of the `devtrace init` output: the boxed ASCII report showing "AI-authored commits," "AI lines still at HEAD," "Human lines still at HEAD," and the per-tool survival breakdown (e.g., Claude vs Cursor lines with distinct survival percentages), styled as a dark-terminal card so it reads instantly as "real CLI output," not a marketing graphic. Caption: "The reveal — in seconds, from history you already have."

2. **The shareable SVG scorecard.** The generated `devtrace-card.svg` output itself — a compact social-card-ratio graphic showing the headline survival percentage as the dominant number, repo name, and tool breakdown as a small bar or list underneath, in DevTrace's minimal color scheme. Caption: "One card, one number — shareable proof, not a screenshot you have to crop."

3. **The tier table.** A clean rendering of the 4-tier detection-confidence table from the README (Confirmed / Instrumented / Heuristic / Unknown, with their confidence scores and basis), presented as its own graphic to make the "we tell you what we don't know" positioning visually explicit rather than buried in text. Caption: "Detection confidence, shown honestly — not just claimed."
