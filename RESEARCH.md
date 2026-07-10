# DevTrace-AI: Research Methodology & Instrument Specification

This document details the scientific foundations, empirical design, data models, and threat-modeling specifications for **DevTrace-AI** as a research instrument in the study of Human-AI developer interaction.

---

## 1. Research Questions (RQs)

DevTrace-AI is engineered to gather continuous, tool-agnostic telemetry to support empirical verification of the following research inquiries:

### **RQ1: Diff Structure & Complexity Variance**
> *How does AI-generated code differ structurally and quantitatively from human-authored code in terms of size, change density, and syntax distribution?*
- **Hypothesis $H_{1,0}$**: There is no significant difference in the insertion-to-deletion ratios or average diff size between AI-assisted and human commits.
- **Variables**: `diff.totalInsertions`, `diff.totalDeletions`, `changeType`.
- **Analysis**: Independent t-test or Mann-Whitney U test comparing insertion density across AI and human groupings.

### **RQ2: The AI Churn and Survival Paradox**
> *What is the long-term survival rate (rework rate) of AI-generated code commits compared to human-written commits within a repository's history?*
- **Hypothesis $H_{2,0}$**: AI-assisted code lines have the same survival rate (remaining unmodified in subsequent commits) as human-authored lines.
- **Variables**: `survivalRate` (at HEAD, via longitudinal git blame attribution) and `survival30d` (windowed 30-day rate, tri-state: `measured` / `window-open` / `unknown` — see §2C).
- **Analysis**: Kaplan-Meier survival curves tracking code line decay over a time series of 30 days or $N$ subsequent commits, restricted to `measured` rows; `window-open` and `unknown` rows are censored, not treated as events.

### **RQ3: Cognitive Load & Effort to Integrate (Developer Experience)**
> *To what extent does task complexity correlate with manual refactoring effort (integration cost) in AI-assisted code generations?*
- **Hypothesis $H_{3,0}$**: There is no correlation between the size of the AI suggestion and the perceived subjective integration effort.
- **Variables**: `annotation.effortToIntegrate` (1-5 Likert scale), `diff.filesChanged`.
- **Analysis**: Spearman's Rank Correlation ($\rho$) between Likert integration ratings and insertion sizes.

### **RQ4: Test Case Reliability & Regression Density**
> *Do AI-assisted commits yield higher local test failure rates than human commits during active development loops?*
- **Hypothesis $H_{4,0}$**: The pass rate of automated tests is identical between AI-assisted and human commits.
- **Variables**: `testResult.exitCode`, `testResult.passed`, `testResult.failed`.
- **Analysis**: Chi-Square ($\chi^2$) test of independence on test outcomes (Pass/Fail) vs. Author origin (Human/AI).

---

## 2. Telemetry Capture Mechanics

To achieve high scientific rigor and construct validity, the framework utilizes objective git repository snapshots rather than self-reported or vendor-specific telemetry:

```
[ Developer Action: Commit ]
             │
             ▼
[ Git post-commit Hook (Async) ]
             │
             ├──► 1. Extract tree hashes: HEAD vs HEAD~1
             ├──► 2. Execute Local Test Suite & Parse stdout/stderr
             ├──► 3. Heuristics Engine: Categorize Change & Detect AI Origin
             ├──► 4. Background Log: Append to database/sessions.jsonl
             └──► 5. Auto-recompile DEVTRACE_LOG.md
```

### **A. Git Tree-Hash Baselines**
Unlike raw working directory diffs which are prone to user modification noise, DevTrace captures changes strictly between commit tree hashes using `git diff-tree`:
$$Diff = \text{TreeHash}(HEAD) \ominus \text{TreeHash}(HEAD\sim 1)$$
This isolates the precise state of the files committed, avoiding workspace contamination.

### **B. AI-Origin Detection: Trailer-First, Tiered Confidence**
Commit attribution is trailer-first and tiered — confidence is claimed only where git gives
hard evidence, and the tier is always attached to the number. This replaced an earlier
3-signal design; the shipped detector (`src/detector.ts`) is a strict evidentiary hierarchy:

| Tier | Meaning | Confidence | Basis |
| :--- | :--- | :--- | :--- |
| 1 — Confirmed | Commit trailer / co-author line (e.g. `Claude`, `Cursor`, `Copilot-Agent-Logs-Url`) | 0.95 | Fact, not inference |
| 2 — Instrumented | DevTrace's own Claude Code hook observed the edits behind the commit | 0.85 | Observed generation, not vendor-attested |
| 3 — Heuristic | Commit velocity ($t_{\text{diff}} < 45\text{s}$, $>20$ lines) or greenfield diff shape ($Ins > 150$, $Del = 0$) | capped at 0.5, labeled `unknown-ai` | Weak prior, never proof |
| 0 — Unknown | No signal either way | 0.3 | Honest "we don't know" — never counted as human |

Tier-3 heuristics are weak priors, not classifiers: velocity fires on `--amend`/squash/typo
commits, and greenfield density fires on vendored code drops or human scaffolding. Neither
is ever surfaced as certainty — both are labeled `unknown-ai`. Tools that leave no commit
trailer (GitHub Copilot in most default configurations, plain inline completions) are nearly
invisible to git-history analysis; DevTrace can only see what git records.

### **C. Line-Survival (Git Blame Churn)**
Longitudinal code stability is analyzed by Blame Attribution. For each session commit $C$, subsequent edits to its lines are tracked:
$$\text{Survival Rate} = \frac{\sum \text{Current lines blamed to commit } C}{\text{Total insertions in commit } C}$$
A low survival rate implies high rework overhead (suggesting the AI output required subsequent debugging).

DevTrace reports two evaluation points. **Still at HEAD** is the share of a commit's lines
still attributed to it at the current HEAD — simple, but biased young, since lines committed
yesterday have had no time to die. **Windowed 30-day survival** evaluates each commit at the
commit closest to $C + 30\text{ days}$, giving every commit the same-length exposure window
so old and new commits are comparable.

Windowed survival is a **tri-state**, not a number with gaps — this is the honest-semantics
rule, not an implementation detail:

| State | Meaning |
| :--- | :--- |
| `measured` | The commit is ≥ 30 days old, a boundary commit exists, and the insertion-weighted rate was computed. |
| `window-open` | The commit is younger than 30 days — there is no 30-day-later state of the repo yet. **Never** reported as 0%. |
| `unknown` | The commit qualified but couldn't be measured (file-size guard, time budget, blame failure). Distinct from a genuine 0%. |

DevTrace never fabricates a survival number. A reported percentage always carries its sample
size (`n=… commits measured`) alongside it.

---

## 3. Threats to Validity

Every empirical software engineering study must evaluate and address threats to validity. DevTrace-AI mitigates these as follows:

| Threat Category | Threat Description | DevTrace-AI Mitigation Strategy |
| :--- | :--- | :--- |
| **Construct Validity** | Developer self-reports of success are subjective and prone to confirmation bias. | Automatically runs the **actual test suite** (`testResult`) and uses objective git metrics rather than pure self-reporting. |
| **Internal Validity** | Hawthorne effect (developers alter code/prompts knowing telemetry is active). | Runs **asynchronously in the background** as a git hook. Requires zero manual interactions during the active coding flow. |
| **External Validity** | Findings from a single developer or single language do not generalize. | Standardized **CSV exports** enable multi-developer aggregation and cross-project analysis in R or Pandas. |
| **Conclusion Validity** | Insufficient sample sizes lead to low statistical power. | Auto-capture on every commit guarantees a high $N$ sample size over standard multi-week development cycles; every reported windowed-survival rate is printed with its `n=…` alongside it, never bare. |
| **Detection Coverage** | Tools that leave no commit trailer (Copilot's default config, inline completions) are invisible to git-history analysis. | Stated as a known blind spot, not silently absorbed — undetected AI authorship is never folded into the "human" bucket; it stays `unknown` (Tier 0, confidence 0.3). |

---

## 4. Analytical Recipes (R / Python)

### **A. Survival Analysis in R**
```R
library(dplyr)

# Load DevTrace CSV (columns: aiTool, aiToolConfidence, survivalRate, survival30d, ...)
data <- read.csv(".devtrace/sessions.csv", colClasses = c(survival30d = "character"))

# survival30d is tri-state, serialized as a numeric string ("0.7500") when measured,
# or the literal "window-open" / "unknown" otherwise — never a fabricated 0.
measured <- data %>%
  filter(!survival30d %in% c("window-open", "unknown", "")) %>%
  mutate(survival30dRate = as.numeric(survival30d))

aggregate(survival30dRate ~ aiTool, data = measured, FUN = summary)
boxplot(survival30dRate ~ aiTool, data = measured, main = "30-day line survival by tool")
```

### **B. Correlation Check in Python (Pandas)**
```python
import pandas as pd
import scipy.stats as stats

df = pd.read_csv(".devtrace/sessions.csv")
# Calculate correlation between insertions and integration effort
spearman_corr, p_val = stats.spearmanr(df['totalInsertions'], df['effortToIntegrate'].dropna())
print(f"Spearman Correlation: {spearman_corr:.3f} (p-value: {p_val:.3e})")
```
