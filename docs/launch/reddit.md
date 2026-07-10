# Reddit launch posts

General rules followed for both: no link-only posts, no "check out my tool" framing, lead with the finding/question, disclose authorship, tool link appears once and naturally (not repeated/bolded), no marketing adjectives.

---

## r/programming — tool announcement angle

**Title:**
```
I built a CLI that retro-scans your git history for AI-code survival rate (local-only, MIT)
```

**Body:**

I wanted to know what fraction of the code Claude/Cursor/Copilot generates for me actually survives, versus gets rewritten a few days later. There wasn't a tool that answered this from data I already had, so I built one.

`devtrace init` scans the last 90 days of your git history, classifies commits as AI- or human-authored, and runs a git-blame pass to compute what percentage of those lines are still at HEAD — plus a proper 30-day windowed survival number that reports "window still open" instead of faking a result for recent commits. It breaks this down per AI tool.

Detection is trailer-first and tiered, and it's honest about the ceiling: commit trailers/co-author lines (Claude, Cursor, `Copilot-Agent-Logs-Url`) are treated as fact (0.95 confidence); an optional local hook that observes Claude Code sessions directly is tier 2 (0.85); everything else falls back to weak heuristics (commit timing, greenfield diff shape) capped at 0.5 confidence and explicitly labeled `unknown-ai`. Tools that don't leave a trailer — Copilot in most default setups — are mostly invisible to this approach, and the README says so rather than pretending otherwise.

Fully local: no account, no telemetry, no network calls. Reads git + (optionally) local Claude Code logs, writes JSONL to `.devtrace/` on your own disk. MIT, zero runtime dependencies.

```bash
git clone https://github.com/davidgdb/DevTrace.git devtrace
cd devtrace && npm install && npm run build
node dist/index.js init
```
(npm package is about to publish; source works today.)

Curious what other people's survival numbers look like — post yours if you run it, especially if it breaks on your history (rebases/squashes/`--amend` are the known weak spots for the heuristic tier).

Repo: https://github.com/davidgdb/DevTrace

---

## r/ExperiencedDevs — discussion-first angle

**Title:**
```
We keep saying AI code is "quickly rewritten" — I decided to actually measure it on my own repo
```

**Body:**

Every team I've talked to has a version of the same anecdote: "half of what Copilot/Cursor/Claude writes gets thrown away within a week." Nobody seems to have an actual number for their own repo — just the anecdote. I wanted the number, so I wrote a script (now a small CLI) that computes it from git history I already had.

The method: classify each commit in the last 90 days as AI- or human-authored, then run git-blame to see what fraction of those originally-committed lines are still present at HEAD. Plus a proper 30-day windowed survival figure — commits younger than 30 days just report "window still open" rather than a fabricated number.

The part I think this sub will care about more than the tool itself: the classification is genuinely hard, and I don't think anyone gets to claim more than partial visibility here. Confident detection only exists where git gives you a hard signal — a commit trailer or co-author line the tool itself writes (Claude, Cursor, some Copilot configs). Below that, everything is inference, and I capped inference-based detection at 0.5 confidence and labeled it explicitly rather than let it masquerade as a solid number. Tools that don't leave a trailer (Copilot, in a lot of default setups) are close to invisible to any git-history-only approach — that's a real gap, not a solved problem.

On my own repo the AI-authored survival rate came out lower than the human-authored rate, which is roughly what I expected but hadn't quantified before. I'd be interested whether that direction holds for people with a longer history or a different tool mix — I don't have enough repos yet to know if this is a general pattern or an artifact of how I work.

If anyone wants to run it on their own history (it's local-only, no account, MIT-licensed) and compare notes on methodology or numbers, I'd rather have that conversation than just announce a tool: https://github.com/davidgdb/DevTrace

Happy to get picked apart on the detection methodology specifically — that's the part I'm least confident is fully correct yet.
