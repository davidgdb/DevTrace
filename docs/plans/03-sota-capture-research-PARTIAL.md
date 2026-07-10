# SOTA Capture-Surface Research — PARTIAL
*The Opus SOTA agent hit the session usage limit mid-run. Two of its research workers completed (Copilot, Windsurf); the market-research agent independently covered Cursor and Claude Code surfaces. Missing: full Claude Code hooks/OTel schema detail, GitClear methodology deep-dive, AI-provenance standards, privacy-safe schema design. Re-run after limit reset to complete.*

## Key finding before it died (IMPORTANT DEFECT)
`src/chat.ts` scrapes `~/.claude/conversations/*.json` — **this path is wrong**. Claude Code stores transcripts at `~/.claude/projects/**/*.jsonl`. The Claude Code capture path is likely broken today and must be fixed + covered by a test in Phase 0.

Detection today relies on: commit-message regex, a 45s velocity heuristic, and greenfield-dump density — all fragile.

---

## GitHub Copilot metrics/usage API (worker report, well-cited)

**Landscape changed in early 2026:** the classic single-JSON "Copilot Metrics API" was **sunset April 2, 2026**, replaced by a report-based **"Copilot usage metrics" API** returning signed download links to **NDJSON** report files:
- Org: `GET /orgs/{org}/copilot/metrics/reports/organization-1-day`, `.../organization-28-day/latest`, `.../user-teams-1-day`, `.../users-1-day`, `.../users-28-day/latest`
- Enterprise equivalents + `enterprise-1-day`/`-28-day`.
- Team-level data via joining `user-teams-1-day` with per-user metrics (changelog 2026-05-14).

**Data:** daily aggregates (active users, interactions, code-gen totals, PR lifecycle) broken down by IDE, feature (completion/chat/agent/CLI), language, model. Per-user report fields: `user_initiated_interaction_count`, `code_generation_activity_count`, `code_acceptance_activity_count`, `loc_suggested_to_add_sum`/`loc_suggested_to_delete_sum`, `loc_added_sum`/`loc_deleted_sum`, feature flags (`used_agent`, `used_chat`, `used_cli`), `ai_credits_used`.

**Limits:**
- Per-day granularity only; orgs need **≥5 seated Copilot users** on a day or that day is excluded.
- Retention: up to **1 year** (new API), data lags ~2 UTC days.
- **NO per-commit or per-file attribution anywhere in the API** — docs explicitly state per-user reports "capture individual activity without commit or file-level attribution."
- Per-seat `last_activity_at` + `last_activity_editor` via `GET /orgs/{org}/copilot/billing/seats`.

**The only code-level AI attribution GitHub produces is git commit trailers:**
- Copilot coding agent / SDK: `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` (numeric-ID bot shape varies); agent commits also carry an **`Agent-Logs-Url`** trailer linking to session logs. On agent commits, **Copilot is primary author and the human is co-author** (inverse of IDE).
- VS Code IDE (`git.addAICoAuthor`, VS Code 1.110+): `Co-authored-by: Copilot <copilot@github.com>`, modes `off`/`chatAndAgent`/`all`.

**Implication for DevTrace:** commit-trailer parsing (which DevTrace already does) is the *correct and only* per-commit surface for Copilot — DevTrace's git-level attribution genuinely complements what the vendor API can't do. Sources: docs.github.com/en/rest/copilot/copilot-usage-metrics, github.blog changelogs 2026-01-29 / 2026-05-14 / 2026-03-20.

## Windsurf (Codeium → owned by Cognition) Analytics API (worker report, well-cited)

- Real, documented **Enterprise-only Analytics API**, service-key auth (key passed in request body), base `https://server.codeium.com/api/v1/`, refreshed every 3h, rate-limited. Docs redirect to docs.devin.ai (Cognition acquired Windsurf July 2025).
- Endpoints: `POST /Analytics` (custom queries), `POST /UserPageAnalytics` (per-user aggregates: activeDays, promptCreditsUsed, last-usage timestamps), `POST /CascadeAnalytics` (per-day linesSuggested/linesAccepted; per-run model/mode/messages/credits; tool-usage counts), `POST /GetTeamCreditBalance`, usage-config endpoints.
- Custom Analytics data sources: autocomplete (`num_acceptances`, `num_lines_accepted`, by language/IDE/date/hour), chat, command, and **PCW "Percent Code Written"** (`percent_code_written`, `codeium_bytes` vs `user_bytes`).
- **Granularity: per-user and per-day/hour. NO per-commit, per-file, or per-repo attribution. NO OTel/webhook/event export** — pull-only REST (DX, Harness SEI, Opsera all poll it).

## Cursor & Claude Code (from market-research agent, needs deepening)

- **Cursor:** team analytics dashboard (adoption, AI requests, tab completions, cost/tokens, per-user daily) + **commit-level AI attribution via the "AI Code Tracking API" on Enterprise**. Docs: cursor.com/docs/account/teams/analytics-api. → Threatens DevTrace's Cursor SQLite scraping AND offers a first-party surface to integrate at team tier.
- **Claude Code:** native analytics dashboard (Teams/Enterprise), Analytics API, and **free OTLP OpenTelemetry export** (token usage, cost, code changes) + a hooks system (PostToolUse etc.) usable for first-party local capture. Docs: code.claude.com/docs/en/monitoring-usage. → Replace JSONL scraping with OTel/hooks as the primary Claude capture path.

## Cross-vendor conclusion (drives the architecture)
No vendor API provides per-commit/per-file attribution for individuals (Cursor Enterprise excepted). **Git-level capture — trailers, blame, survival — is exactly the layer the vendors don't own**, which is DevTrace's defensible ground. Capture priority: (1) git trailers + local first-party surfaces (Claude Code hooks/OTel), (2) vendor team APIs as optional team-tier connectors, (3) SQLite/JSONL scraping only as fallback, clearly labeled fragile.

## Still to research (re-run after limit reset)
1. Claude Code hooks + OTel event schema in detail (exact events, attribution fields).
2. OTel GenAI semantic conventions status; AI-provenance standards (git trailer conventions beyond Copilot).
3. GitClear detection methodology + academic detection SOTA (2024–2026) and realistic heuristic accuracy limits.
4. Privacy-safe telemetry schema (metrics/hashes only, no prompt bodies) + GDPR posture.
5. Data-moat verdict on aggregated anonymized survival benchmarks.
