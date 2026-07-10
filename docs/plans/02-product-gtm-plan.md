# DevTrace: Product & Go-To-Market Plan
*From academic instrument to a $10–15/mo developer product, built solo + AI agents*
*(Produced by Opus product-strategy agent, 2026-07-10)*

## TL;DR recommendation

Reposition DevTrace from "empirical telemetry framework for researchers" to **"know what your AI code actually costs you"** — a survival/rework lens on AI-generated code. Ship the local capture + CLI report as a free, MIT-licensed open-source tool that produces genuinely surprising numbers on the first run. Charge for **history, sync, dashboards, and team aggregation**. The wedge is the individual scorecard (viral, free); the money is the team AI-ROI dashboard (per-seat, sold to leads/EMs). The content *is* the product's output: "we measured how much AI-generated code survives 30 days." That data doesn't exist publicly at scale, and you are sitting on the collection instrument.

The market verdict shapes everything below: individual WTP is weak, so the individual tier exists to *acquire and go viral*, not to monetize. Design the free tier to be shared, and the paid tiers to be expensed by a team.

---

## 1. Positioning

### Candidate A — "Know what your AI code actually costs you" (survival / rework angle)
- **One-liner:** *DevTrace measures how much of your AI-generated code survives — and how much you quietly rewrite.*
- **Emotional hook:** **Suspicion, vindicated.** Every engineer has a nagging feeling that a chunk of what Copilot/Cursor/Claude generates gets thrown away within a week. Nobody has the number. DevTrace gives them the number for their own repo. It converts a vibe ("AI slop") into a metric (churn/survival rate).
- **Who it's for:** the skeptic and the curious — broadest possible top-of-funnel. This is the headline that gets upvoted on HN.
- **Risk:** reads as anti-AI. Mitigate by staying neutral/empirical — you measure, you don't editorialize. Some of the data will show AI code surviving *fine*, and that's a feature: credibility.

### Candidate B — Personal AI-coding scorecard
- **One-liner:** *Your AI pair-programming report card: survival rate, rework, tests-passed, by tool and model.*
- **Emotional hook:** **Self-quantification / status.** Same instinct as GitHub Wrapped, WakaTime, and Strava. Shareable brag/confession asset ("42% of my Cursor code survived 30 days 💀").
- **Who it's for:** individual ICs, indie hackers, AI-tooling enthusiasts.
- **Risk:** individual WTP is weak. Great for virality and adoption, poor as a revenue center. Keep it as the free acquisition surface — not the paid pitch.

### Candidate C — Team AI-ROI dashboard
- **One-liner:** *See what your team's AI coding tools are actually delivering — survival, rework cost, and ROI per tool, per repo.*
- **Emotional hook:** **Accountability / defensibility.** An eng lead just expensed $20–100/seat/mo across the team for Copilot + Cursor + Claude. Finance and their VP are asking "is it working?" DevTrace is the answer they can put in a slide. Also serves the lead's private anxiety: *is AI making my codebase worse and I can't see it?*
- **Who it's for:** eng leads, EMs, staff engineers, platform/DevEx teams. Where the money is.
- **Risk:** longer sell, needs multi-dev aggregation and privacy story first. Not a day-1 launch surface.

### Recommendation

**Lead the market with A. Package the free product as B. Monetize primarily via C.** These are a funnel, not competitors:
- **A is the headline** — Show HN, blog title, tweet.
- **B is the free product** — what a solo dev gets in 5 minutes; inherently shareable, drives the open-source flywheel.
- **C is the business** — once a few devs on a team run it, the lead wants the aggregate. Per-seat, expensed, sticky.

DevTrace isn't competing with the assistants — it's the **meta-layer that measures them**: a cleaner, non-cannibalizing position.

**Naming note:** drop "-AI" and the academic framing from all public surfaces. "DevTrace" alone. Keep RESEARCH.md as a `/research` page — scientific rigor is a *trust asset*, not the pitch.

---

## 2. Packaging & Pricing

**Governing principle:** local capture must always be free, or you kill adoption and hand the RCE/privacy narrative to a competitor. Charge for what requires *your servers, retention, and aggregation* — sync, history beyond a window, dashboards, team rollups, reports.

### Tier table

| | **Free (OSS CLI)** | **Pro — $12/mo** ($10 annual) | **Team — $15/seat/mo** (min 3 seats, annual: $12) |
|---|---|---|---|
| **Positioning** | Personal scorecard | Personal history + trends | AI-ROI dashboard for leads |
| Local capture (git hook, Claude/Cursor scraping) | ✅ Unlimited, forever | ✅ | ✅ |
| CLI churn/survival report (`devtrace report`) | ✅ Current snapshot | ✅ | ✅ |
| CSV / JSON export | ✅ | ✅ | ✅ |
| AI-vs-human classification | ✅ | ✅ | ✅ |
| Local data retention | Full (your disk) | Full | Full |
| **Cloud sync** | ❌ | ✅ All machines | ✅ |
| **History & trend charts (web)** | Last 7 days (local) | ✅ Unlimited, trends | ✅ |
| **Weekly survival digest** (email + `devtrace digest`) | ✅ CLI only, current week | ✅ Email + trends | ✅ Per-dev + team |
| **Per-tool / per-model breakdown** | Basic | ✅ Full, over time | ✅ |
| **Shareable scorecard card** (PNG/OG) | ✅ (drives virality) | ✅ Custom | ✅ |
| **Team aggregation dashboard** | ❌ | ❌ | ✅ By repo, dev, tool |
| **AI-ROI report** (exportable PDF for VP/finance) | ❌ | ❌ | ✅ |
| **Repo-level & org rollups** | ❌ | ❌ | ✅ |
| **SSO / admin / seat management** | ❌ | ❌ | ✅ |
| **Privacy controls** (metadata-only mode) | ✅ Local | ✅ | ✅ Org-enforced |
| **Support** | Community | Email | Priority + onboarding call |

### Pricing rationale
- **$12 Pro** sits just under Copilot Pro ($10) psychologically and well under Cursor/Claude Pro ($20). Reads as an *add-on*, not a competitor.
- **$15/seat Team** undercuts Cursor Teams ($40) and Copilot Business ($19) — deliberately, because DevTrace is a *complement* bought *on top of* those tools. A 10-person team = $150/mo to know whether their $2,000/mo of AI tooling is working. That ROI math is the sales pitch.
- **Don't** build Enterprise yet. Add SSO/SCIM/audit-log tier ($30–40/seat) only when 3–5 teams pull you there.

### What stays free and why (non-negotiable)
Local capture, current-snapshot report, CSV export, one shareable card. The moment capture requires payment, someone forks the MIT repo and ships the free version. Monetize *continuity and aggregation* — genuinely server-side, genuinely worth money to a team.

---

## 3. Activation loop — `npx devtrace init` to aha in under 5 minutes

**The aha-moment is a single number the user did not know and cannot un-know: their AI code survival rate.**

### First-run spec (target: < 5 min)

```
$ npx devtrace init
```

**Step 0 — Zero-config detect (0–5s).** Detect git repo, Claude Code JSONL + Cursor SQLite presence, which AI tools have touched this repo:
```
DevTrace found: git repo ✓  ·  Claude Code logs ✓  ·  Cursor chat DB ✓
No account needed. Nothing leaves your machine unless you run `devtrace sync`.
```
The "nothing leaves your machine" line is load-bearing — the trust unlock for running an unknown `npx` command.

**Step 1 — Retro-scan, not wait-for-commits (5s–3min).** *Critical design change from the current product.* Current tool captures forward from install via post-commit hook — the aha-moment is *days away*, which kills activation. Instead, `init` immediately runs a **retroactive** survival analysis over the last ~90 days of existing history: classify past commits AI-vs-human, run git-blame survival. Progress bar. The user already has the data; give them the payoff *now*.

**Step 2 — The reveal (the aha).**
```
┌─ Your AI code, last 90 days ──────────────────────────────┐
│   AI-authored commits:        213  (61% of all commits)    │
│   AI lines still alive today:  54%  ← survival rate        │
│   Human lines still alive:     79%                         │
│   By tool:   Cursor   48% survival                         │
│              Claude   67% survival                         │
│   You rewrote ~12,400 AI-generated lines within 30 days.   │
└────────────────────────────────────────────────────────────┘
  → Shareable card saved to ./devtrace-card.png
  → Install the hook to track this weekly:  devtrace hook install
  → See your full history & trends:         devtrace sync   (free account)
```

**Step 3 — Two forward hooks, one CTA.**
- `devtrace hook install` → the weekly ritual (retention).
- `devtrace sync` → free account, uploads *metadata only by default*, unlocks web history. Soft ask *after* value is delivered.

### Why retroactive scan is the single most important change
The academic version's value is invisible until weeks of commits accumulate. Retro-scanning existing git + AI logs collapses time-to-aha from *days to minutes*. This one change is the difference between a tool people try and a tool people share.

### Weekly retention hook — the "AI Code Survival Report"
- **CLI:** `devtrace digest` (free, current week).
- **Email (Pro/Team):** every Monday 9am local.

Subject lines (rotate, provocative and specific):
- `"37% of last week's AI code is already gone"`
- `"Your Cursor survival rate dropped 8 points this week"`
- `"You rewrote 1,900 lines of AI code last week — here's where"`
- `"Claude beat Cursor in your repo last week (71% vs 44% survival)"`

The per-tool horse-race framing is the stickiest element — an ongoing narrative the user wants next week's episode of.

---

## 4. Launch plan — 90-day GTM for a solo founder

**Strategy:** stack platforms so each warms the next; the *data itself* is the recurring content engine. Flywheel: OSS repo → surprising numbers → shared cards/threads → stars + traffic → aggregate anonymized data becomes a report → report drives press/HN → more installs.

### Phase 0 — Pre-launch (Days -14 to 0)
- Ship retroactive `init` + shareable card. **The only hard gate before launching.**
- Repo hygiene: new-positioning README, 20-second GIF of the reveal, MIT license visible, `/research` page (repurposed RESEARCH.md) as credibility asset.
- Seed **BetaList** and **Dev Hunt** — low stakes, warms reviews, surfaces bugs.
- Build-in-public thread on X: post your *own* repo's ugly survival rate — honesty is the currency.

### Phase 1 — Technical launch (Days 1–30): "the number nobody has"
**Day 1 — Show HN.** Weekday (Tue–Thu), ~8am Pacific. Camp in comments all day.
- **Title:** `Show HN: DevTrace – Measure how much of your AI-generated code actually survives`
- First comment: methodology (git-blame survival, detection heuristics, all local, MIT), your own numbers, explicit invitation to poke holes in the classification.

**Day 3–5 — Flagship data post:** *"We measured how much AI-generated code survives 30 days."* Cross-post to dev.to; separate HN link post if organic.

**Week 2 — Reddit, carefully** (lead with data, never "check out my tool"):
- **r/ExperiencedDevs** — survival findings as discussion, tool linked in a comment.
- **r/programming** — the data post.
- **r/cursor**, **r/ClaudeAI** — per-tool breakdown ("Cursor vs Claude survival in my own repo"); these communities love horse-race data.

**Weeks 3–4 — X cadence:** one data card/finding every 2–3 days. Shareable PNGs are the fuel.

### Phase 2 — Product Hunt + flywheel (Days 31–60)
- **Product Hunt launch** (~Day 35) with HN receipts + testimonials. Tagline: *"Know what your AI code actually costs you."*
- **Ship Pro + sync by Day 40** so PH traffic hits a product with something to buy.
- **Monthly survival report** from opt-in aggregate data ("across 4,000 repos: median AI survival was 58%") — each is a fresh HN/press hook. You own this data category.
- Pitch dev newsletters (**TLDR**, **Pragmatic Engineer**, **Bytes**) with the data post.

### Phase 3 — Team motion (Days 61–90)
- **Ship Team dashboard by Day 65.** Trigger: spot free/Pro users sharing a repo/org, email the senior one: *"3 people on [org] are running DevTrace. Want the team view?"*
- **Buyer content:** *"How to tell your VP whether AI coding tools are actually working"* — r/ExperiencedDevs + LinkedIn.
- **Direct outreach:** 20–30 eng leads at 20–200-person startups. Pitch: "$150/mo to know if your $2K/mo of AI tooling is working."
- **One case study** with a real number ("Cursor survival was 40% on backend; moved those seats to Claude") — worth more than any launch.

### The open-source flywheel
MIT CLI → surprising personal number → shareable card + thread → stars + word of mouth → bigger opt-in dataset → monthly survival reports → press/HN coverage → more installs. The moat isn't the code (forkable) — it's the **accumulating cross-repo dataset** and **team accounts** that don't migrate.

---

## 5. Metrics & kill criteria

| Metric | Day 30 | Day 60 | Day 90 | Why it matters |
|---|---|---|---|---|
| GitHub stars | 500 | 1,500 | 3,000 | Flywheel proxy |
| `init` runs (installs) | 1,000 | 4,000 | 10,000 | Top of funnel |
| **Activation rate** (init → saw report → hook or sync) | ≥ 35% | ≥ 40% | ≥ 45% | The aha landed |
| **Share rate** (card/social mention per install) | ≥ 5% | ≥ 7% | ≥ 8% | Flywheel self-sustaining |
| Weekly digest retention (WAU/registered, wk 4) | ≥ 30% | ≥ 35% | ≥ 40% | Ritual sticks |
| Free → Pro conversion | — | ≥ 2% | ≥ 3% | Individual WTP sanity check |
| **Paying teams** | 0–1 | 2–3 | **5–8** | The actual business |
| MRR | — | $300 | **$1,000+** | Viability |

### Decision thresholds
- **CONTINUE** if by Day 90: ≥ 8,000 installs, activation ≥ 45%, share rate ≥ 7%, **and ≥ 5 paying teams / ~$1K MRR**. → Build Enterprise tier, chase the data-report press loop.
- **PIVOT** if funnel strong but team conversion dead (0–1 teams, Pro < 1%): people love the *data*, won't pay for the *tool*. Pivot to (a) selling aggregate benchmark reports ("State of AI Code Survival" — sponsors, analysts, AI-tool vendors), or (b) sales-led annual team contracts.
- **KILL / rethink** if activation < 25%, or installs < 2,000 with share rate < 3%, and MRR ~$0: the core bet — that "AI code survival" is a number people care about — is false. Sunset, or retreat to academic-instrument niche (grants/institutional licensing).
- **Earliest kill signal (Day 30):** activation < 25% → stop launching, fix time-to-aha *before* spending the Product Hunt shot.

### The one thing to get right
Everything hinges on the **retroactive first-run reveal**. Build that, make the number shareable, and let the data — which no one else has at scale — be both the product and the marketing.

**Sources:** [AI coding tools pricing 2026 (Developers Digest)](https://www.developersdigest.tech/blog/ai-coding-tools-pricing-2026), [Developer tool pricing strategy (daily.dev)](https://business.daily.dev/resources/developer-tool-pricing-strategy-free-tier-enterprise-contracts/), [AI coding assistant pricing & ROI guide (getdx)](https://getdx.com/blog/ai-coding-assistant-pricing/), [Product Hunt alternatives / launch stacking (LaunchList)](https://getlaunchlist.com/blog/product-hunt-alternatives), [How companies got #1 on Product Hunt (RocketDevs)](https://rocketdevs.com/blog/how-to-launch-on-product-hunt).
