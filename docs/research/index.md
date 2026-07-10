# How DevTrace measures AI code survival

DevTrace answers one question with git's own records: **of the lines an AI tool
wrote in your repo, how many are still alive N days later?** This page explains
exactly how that number is produced, what it can and cannot claim, and how to
audit or re-analyze the raw data yourself. Everything below runs locally — the
inputs are your git history, the outputs are files on your own disk.

## The core metric: line survival

For a commit *C*, survival is reverse blame attribution:

```
survival(C) = lines at the evaluation point still blamed to C
              ────────────────────────────────────────────────
              total lines inserted by C
```

Rather than blaming every commit separately (O(commits × files)), DevTrace
blames each file once at the evaluation point and attributes every surviving
line back to the commit that introduced it — O(files) blame invocations,
amortized across all commits in the window.

Two evaluation points are reported:

- **Still at HEAD** — the share of a commit's lines still attributed to it at
  the current HEAD. Simple, but biased young: lines committed yesterday have
  had no time to die.
- **Windowed 30-day survival** — the share of a commit's lines still alive at
  the commit closest to *C* + 30 days. Every commit gets the same-length
  exposure window, so old and new commits are comparable.

### Windowed survival is a tri-state, not a number with gaps

A commit's 30-day survival is one of exactly three things:

| State | Meaning |
|---|---|
| `measured` | The commit is ≥ 30 days old, a boundary commit exists, and the insertion-weighted rate was computed. |
| `window-open` | The commit is younger than 30 days. There is no 30-day-later state of the repo yet. **Never** reported as 0%. |
| `unknown` | The commit qualified but couldn't be measured (file-size guard, time budget, blame failure). Distinct from a genuine 0%. |

This is a deliberate design rule, not an implementation detail: DevTrace never
fabricates a survival number. If you see `n=1 commit measured` next to a
percentage, that's the honest sample size, stated where you can't miss it.

## How AI authorship is detected

Detection is trailer-first and tiered. Confidence is claimed only where git
gives hard evidence, and the tier is always attached to the number:

| Tier | Meaning | Confidence | Basis |
|---|---|---|---|
| 1 — Confirmed | Commit trailer / co-author line (e.g. `Claude`, `Cursor`, `Copilot-Agent-Logs-Url`) | 0.95 | Fact, not inference |
| 2 — Instrumented | DevTrace's own Claude Code hook observed the edits behind the commit | 0.85 | Observed generation, not vendor-attested |
| 3 — Heuristic | Commit velocity (< 45 s after parent, > 20 lines) or greenfield diff shape (150+ insertions, 0 deletions) | capped at 0.5, labeled `unknown-ai` | Weak prior, never proof |
| 0 — Unknown | No signal either way | 0.3 | Honest "we don't know" — never counted as human |

**Known blind spots, stated plainly:** tools that leave no commit trailer
(GitHub Copilot in most default configurations, plain inline completions) are
nearly invisible to git-history analysis — DevTrace can only see what git
records. Tier-3 heuristics can misfire on `--amend`, squashes, rebases, and
vendored code drops; they are surfaced as `unknown-ai`, never as certainty.

## Capture mechanics

Metrics come from git object state, not self-reports:

- **Diffs between commit tree hashes** (`git diff-tree HEAD~1 HEAD`), so the
  measurement is immune to working-directory noise.
- **Forward capture** via an asynchronous post-commit hook — zero interaction
  during coding, which also avoids the observer effect of tools you have to
  invoke deliberately.
- **Retroactive scan** walks the last 90 days of history on `init`, so you get
  a real number in seconds instead of after weeks of instrumentation.

## Threats to validity

| Threat | How it shows up | Mitigation / residual risk |
|---|---|---|
| Attribution noise | Squash merges, rebases, `--amend` re-author lines | Tier system caps heuristic confidence at 0.5; re-authored lines count toward the rewriting commit |
| Refactor ≠ failure | A surviving-but-moved line can be blamed to the mover | Survival measures *stability*, not *quality*; a rename-heavy refactor lowers survival without implying bad code — read it as rework cost, not correctness |
| Young-code bias | Recent lines haven't had time to be rewritten | Windowed 30-day metric with `window-open` state; HEAD-survival is labeled as such |
| Small samples | Low-commit repos produce noisy rates | Sample size (`n=…`) is printed next to every windowed rate |
| Invisible tools | No trailer → undercounted AI share | Reported as a stated limit; `unknown` is a first-class bucket, never folded into "human" |

## Analyze the raw data yourself

Every session is a JSONL row in `.devtrace/`, exportable to CSV
(`devtrace export`). Columns include `aiTool`, `aiToolConfidence`,
`totalInsertions`, `totalDeletions`, `changeType`, `survivalRate` (at HEAD),
and `survival30d` (the tri-state above). Compare survival by tool in R:

```r
data <- read.csv(".devtrace/sessions.csv")
aggregate(survivalRate ~ aiTool, data = data, FUN = summary)
boxplot(survivalRate ~ aiTool, data = data, main = "Line survival at HEAD by tool")
```

Or in Python:

```python
import pandas as pd
df = pd.read_csv(".devtrace/sessions.csv")
print(df.groupby("aiTool")["survivalRate"].describe())
```

## Privacy

100% local. Only commit metadata (hashes, diff stats, timestamps, detected
tool + confidence) is captured — never source code or prompt content unless
you explicitly annotate a session. No network calls, no telemetry, no
accounts.

---

*Source: [github.com/davidgdb/DevTrace](https://github.com/davidgdb/DevTrace) ·
Deeper methodology notes live in
[RESEARCH.md](https://github.com/davidgdb/DevTrace/blob/main/RESEARCH.md).*
