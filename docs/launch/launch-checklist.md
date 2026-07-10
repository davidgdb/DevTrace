# Launch checklist

Ordered from `docs/plans/02-product-gtm-plan.md` §4 (Launch plan — 90-day GTM). Day numbers are relative to Day 1 = Show HN day. This is a checklist, not a schedule commitment — dates shift; order and gates don't.

## Prerequisites (must be true before Day 1)

- [ ] `devtrace init` ships retroactive scan + shareable card (the only hard launch gate per the plan — do not launch without this)
- [ ] `@devtrace-ai/cli` published to npm (`npx @devtrace-ai/cli init` works as advertised in README)
- [ ] GitHub repo (`davidgdb/DevTrace`) set to public, MIT license visible
- [ ] README reflects current positioning ("know what your AI code actually costs you," not the academic framing) — confirm this is still current before posting
- [ ] 20-second GIF of the reveal box recorded (for README + HN/PH/Reddit posts)
- [ ] `/research` page live (repurposed RESEARCH.md) as the credibility/rigor asset
- [ ] Own-repo numbers run and recorded — needed for Show HN first comment and build-in-public posts; do not launch without your own real survival number in hand
- [ ] Draft assets reviewed for overclaiming (this pass — done)

## Phase 0 — Pre-launch (Days -14 to 0)

- [ ] Seed BetaList listing
- [ ] Seed Dev Hunt listing
- [ ] Post build-in-public thread on X with your own repo's real survival number (honesty as the opener, not a teaser)
- [ ] Watch for early bug reports from BetaList/Dev Hunt traffic and patch before Day 1

## Phase 1 — Technical launch (Days 1–30): "the number nobody has"

- [ ] **Day 1 — Show HN.** Post Tuesday–Thursday, ~8am Pacific. Use `docs/launch/show-hn.md`. Camp in comments all day — answer detection-accuracy and privacy questions promptly using the prepared answers.
- [ ] **Days 3–5 — Flagship data post.** "We measured how much AI-generated code survives 30 days" — cross-post to dev.to; separate HN submission only if organic interest justifies it (don't self-post twice).
- [ ] **Week 2 — Reddit.** Use `docs/launch/reddit.md`.
  - [ ] r/ExperiencedDevs (discussion-first variant)
  - [ ] r/programming (tool-announcement variant)
  - [ ] r/cursor — per-tool breakdown angle (Cursor vs Claude survival), not in current draft set — write closer to the day using real numbers by then
  - [ ] r/ClaudeAI — same per-tool angle, Claude-side framing
- [ ] **Weeks 3–4 — X cadence.** One data card or finding every 2–3 days using the shareable SVG card output.
- [ ] **Day 30 checkpoint — check activation rate before doing anything else.** See kill criterion below. Do not proceed to Product Hunt prep if this gate fails.

## Phase 2 — Product Hunt + flywheel (Days 31–60)

- [ ] Only proceed past this line if Day 30 activation ≥ 25% (see kill criterion)
- [ ] Ship Pro tier + cloud sync by Day 40 (so PH traffic hits something purchasable)
- [ ] Product Hunt launch around Day 35, using `docs/launch/producthunt.md`, referencing HN traction/receipts
- [ ] Publish first monthly survival report from opt-in aggregate data once volume supports a real number — do not publish a placeholder or estimated stat
- [ ] Pitch dev newsletters (TLDR, Pragmatic Engineer, Bytes) with the data post

## Phase 3 — Team motion (Days 61–90)

- [ ] Ship Team dashboard by Day 65
- [ ] Trigger-based outreach: when multiple users from the same org/repo are detected, email the senior one about the team view
- [ ] Publish buyer-facing content: "How to tell your VP whether AI coding tools are actually working" — r/ExperiencedDevs + LinkedIn
- [ ] Direct outreach to 20–30 eng leads at 20–200-person startups
- [ ] Land one case study with a real, specific number before broader team-tier push

## Metrics to watch throughout

Track weekly starting Day 1, not just at phase boundaries:

| Metric | Day 30 target | Day 60 target | Day 90 target |
|---|---|---|---|
| GitHub stars | 500 | 1,500 | 3,000 |
| `init` runs (installs) | 1,000 | 4,000 | 10,000 |
| Activation rate (init → saw report → hook or sync) | ≥ 35% | ≥ 40% | ≥ 45% |
| Share rate (card/mention per install) | ≥ 5% | ≥ 7% | ≥ 8% |
| Weekly digest retention (WAU/registered, wk 4) | ≥ 30% | ≥ 35% | ≥ 40% |
| Free → Pro conversion | — | ≥ 2% | ≥ 3% |
| Paying teams | 0–1 | 2–3 | 5–8 |
| MRR | — | $300 | $1,000+ |

## Kill / pivot / continue thresholds

- **Earliest kill signal — Day 30: activation < 25% → stop launching, do not proceed to Product Hunt.** Fix time-to-aha in the product first; do not spend the Product Hunt shot on an unfixed activation problem.
- **KILL / rethink** if by Day 90: activation < 25%, or installs < 2,000 with share rate < 3%, and MRR ~$0 — the core bet (people care about their AI-code survival number) is false. Sunset or retreat to an academic-instrument niche.
- **PIVOT** if the funnel is strong but team conversion is dead (0–1 paying teams, Pro < 1%) by Day 90 — people like the data, won't pay for the tool. Pivot to selling aggregate benchmark reports or sales-led annual team contracts.
- **CONTINUE** if by Day 90: ≥ 8,000 installs, activation ≥ 45%, share rate ≥ 7%, and ≥ 5 paying teams / ~$1K MRR. Build the Enterprise tier next, keep the data-report press loop running.
