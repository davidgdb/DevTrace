# Show HN

## Title (≤80 chars)

```
Show HN: DevTrace – measure how much of your AI-generated code survives
```
(73 chars)

Backup option if that reads too close to existing "AI code" posts:
```
Show HN: I measured how much of my AI-generated code survives 30 days
```
(71 chars)

## Post body (first person, David)

I kept having the same argument with myself: some fraction of what Claude/Cursor/Copilot generates for me gets rewritten within days, but I had no idea how much. Just a vibe. So I built a CLI that answers it from data already sitting in my own git history.

`devtrace init` retro-scans the last 90 days of commits, classifies each one AI vs human, and runs a git-blame survival pass to show what fraction of those lines are still alive at HEAD — plus a proper 30-day windowed survival number (commits younger than 30 days are reported as "window still open," never faked). It breaks the result down per tool (Claude vs Cursor vs Copilot, where visible) so you can see which one you're quietly cleaning up after more.

The honest part, up front: detection is trailer-first. DevTrace only claims high confidence when git gives it hard evidence — a commit trailer or co-author line (Claude, Cursor, `Copilot-Agent-Logs-Url`, etc). Below that, it has an optional hook that observes Claude Code sessions directly (still metadata only, never prompt text). Below *that* it falls back to weak heuristics — commit velocity, greenfield diff shape — capped at 0.5 confidence and labeled `unknown-ai`, never presented as certainty. And below that: if there's no signal, it says "unknown," not "human." The one thing I did not want to ship was a tool that quietly overclaims what it can see.

Practical implication of that: Copilot in most default configs leaves no trailer, so it's largely invisible to this kind of git-history analysis. If you use Copilot heavily and expect a clean per-tool number for it, you won't get one yet — that's a real limitation, not a bug I plan to hide.

Everything is local. No account, no telemetry, no network calls. It reads your git history and (optionally) Claude Code's local logs, writes JSONL to `.devtrace/` on your own disk, and that's it. MIT licensed, zero runtime dependencies, so it's auditable in about five minutes if you don't trust me.

If you run it, I'd genuinely like to know your number — reply with your survival rate and which tool you used. And if you can break the detection (rebases, squashes, `--amend`, vendored code drops are the known soft spots), tell me — that's exactly the kind of poking I want before this gets wider use.

Repo: https://github.com/davidgdb/DevTrace

## Anticipated tough questions + prepared answers

**"How accurate is the detection, really?"**
Tier 1 (commit trailers) is as accurate as the trailer itself — it's not an inference, it's the tool telling git who wrote the commit, so it's only wrong if someone hand-edits the trailer or the trailer lies. Tier 2 (the Claude Code hook) is DevTrace observing the actual edit events behind a commit, so it's solid but self-reported by the integration rather than vendor-attested. Tier 3 (heuristics: commit velocity under 45s, or a greenfield diff shape with 150+ insertions and 0 deletions) is a weak statistical prior, capped at 0.5 confidence, labeled `unknown-ai`, and it will misfire on rebases, squashes, `--amend`, and bulk vendored-code drops. I'd rather under-claim than ship a fake-precise number — anything below tier 2 is explicitly flagged as a guess, not a fact.

**"Isn't this just `git blame` with extra steps?"**
`git blame` tells you who last touched a line. It doesn't tell you whether that line originated from AI or a human, and it doesn't tell you a survival rate — how much of what was written on day 0 is still there 30 days later. DevTrace layers AI/human classification on top of blame history and computes windowed survival (not just "who owns this line right now"), plus per-tool breakdowns you can't get from blame alone. The commit classification is the actual novel work; blame is one input to the survival calculation, not the whole thing.

**"What about privacy — are you uploading my code?"**
No. There's no sync, no account, no server in the current build. Everything runs locally: it reads your git log and (if you opt into the Claude Code hook) local session metadata, and writes results as JSONL to `.devtrace/` on your disk. It captures commit hashes, diff stats, timestamps, and detected tool/confidence — never your source code or prompt content unless you explicitly annotate a session with it yourself. It's MIT-licensed and zero-dependency specifically so this claim is checkable, not just asserted.
