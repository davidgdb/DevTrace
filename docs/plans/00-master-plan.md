# DevTrace Master Plan — Monetization Verdict & Roadmap
*Synthesized 2026-07-10 (overnight session) from four Opus specialist reports. Full detail in the sibling docs:*
- `01-market-research.md` — competitive landscape, pricing, GO/NO-GO
- `02-product-gtm-plan.md` — positioning, tiers, activation, 90-day launch, kill criteria
- `03-sota-capture-research-PARTIAL.md` + `03b-...-completion.md` — capture surfaces, standards, detection limits, privacy
- `04-architecture-audit-build-plan.md` — codebase audit, target architecture, phased tasks, definition of done

## The Verdict (honest)

**$10–15/mo individual subscription: NO-GO.** WakaTime (the category winner) = ~$660K ARR after 13 years with no AI features; GitClear already sits on $14.95 with a free tier and line-level attribution; vendors give the usage layer away free.

**Repositioned product: CONDITIONAL GO.** The defensible wedge is a **local-first AI code survival scorecard**:
- **Free MIT CLI** = viral acquisition (personal scorecard, shareable card, retroactive 5-minute reveal).
- **Money = team tier** (~$15/seat or $99–199/mo flat) sold to eng leads justifying AI spend, especially privacy-constrained teams.
- **Moat** = accumulating cross-repo survival dataset → annual "State of AI Code Survival" report (GitClear playbook) + team accounts.
- **Sober expectation:** likely <$1K MRR year 1; $1–4K MRR plausible if the team wedge lands. Lifestyle business, not venture-scale.

**Why the wedge is real:** confirmed across vendor APIs (Copilot, Cursor non-Enterprise, Windsurf, Claude Code) that **no one offers per-commit/per-file attribution to individuals or ordinary teams**. Git-level capture — trailers, git notes, blame, survival — is the layer vendors don't own.

## Strategy (one paragraph)
Lead marketing with "know what your AI code actually costs you"; ship the free scorecard CLI whose `npx devtrace init` retro-scans 90 days of existing history and reveals the survival number in under 5 minutes (the single most important product change); detect via a 4-tier confidence scheme with commit trailers/git-notes as Tier-1 truth and heuristics demoted to labeled weak priors; monetize continuity + aggregation (sync, history, team rollups, AI-ROI PDF) on a Cloudflare Workers + D1 + Stripe stack; publish recurring survival-benchmark reports as both content engine and moat.

## Definition of Done (replaces "production-level-ready")
Phase 0 DoD (full checklist in `04` §4): `npx devtrace init` works from a clean machine; retro-scan reveal < 5 min; Claude capture fixed (correct path, repo-correlated) with fixture tests; trailer-first detector with no fabricated confidence; MIT LICENSE present; real `node:test` suite, no home-dir pollution; GitHub Actions CI green on macOS+Linux × Node 18/20/22; clean `npm publish --dry-run` tarball; product README with honest badges.

## Execution status (this session)
- **Phase 0 (T0.1–T0.7 in `04` §3):** being implemented tonight by sequential Sonnet agents, one commit per task, on a feature branch. Bounded stop-conditions: any failed acceptance check → stop and report; no `npm publish` (dry-run only); no cloud resources; no files outside this repo.
- **Awaiting David's decision (plan-gate):**
  1. Approve the positioning pivot (individual $10-15 → free CLI + team-tier monetization)?
  2. npm package name + actual publish (outward-facing — not done without approval).
  3. Phase 1 (report/card/digest, Claude hook capture) and Phase 2 (cloud, Stripe) builds.
  4. GTM launch sequence (Show HN etc., `02` §4).

## Key risks (from `04`)
1. Detection credibility: trailer-first tiers are non-negotiable before any launch.
2. Survival semantics: label the number precisely ("lines still attributed to their original AI commit at HEAD"); windowed 30-day survival in Phase 1.
3. Keep the core zero-dep (npx dies on native deps; WASM-only rasterization).
4. Benchmark retro-scan on a large real repo before promising <5 min.
