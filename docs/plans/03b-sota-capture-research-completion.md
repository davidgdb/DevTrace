# DevTrace SOTA Capture Research — Completion Report (mid-2026)
*(Opus research agent. Completes the gaps in 03-sota-capture-research-PARTIAL.md.)*

## Gap 1 — Claude Code local capture surfaces

**Hooks** ([docs](https://code.claude.com/docs/en/hooks)): stable events `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Notification`, `Stop`, `SubagentStop`, `PreCompact`. Every hook gets stdin JSON: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`; `PostToolUse` adds `tool_name`, `tool_input`, `tool_response`. Edit `tool_input = {file_path, old_string, new_string}` → a `PostToolUse` hook matching `Edit|Write|MultiEdit` **can reconstruct file path + lines added/removed itself**. No model name in payload — capture it once per session via `SessionStart` and join on `session_id`.

**OpenTelemetry** (`CLAUDE_CODE_ENABLE_TELEMETRY=1`, [docs](https://code.claude.com/docs/en/monitoring-usage)): `claude_code.lines_of_code.count` (attrs type added/removed, **model**), `claude_code.code_edit_tool.decision` (tool_name, accept/reject, language), `commit.count`, `pull_request.count`, `token.usage`/`cost.usage`; all carry `session.id`/`user.id`/`organization.id`. **Limit:** no commit SHA except `git_commit_id` in opt-in `tool_result` logs (`OTEL_LOG_TOOL_DETAILS=1`).

**Transcript JSONL** (`~/.claude/projects/<slugified-cwd>/<session-uuid>.jsonl`): per-line `type`, `uuid`, `timestamp`, `sessionId`, `cwd`, `gitBranch`, `version`, `message.content[]`, `message.usage`. Edit-diff schema (`toolUseResult`) is **undocumented, unstable, has broken across versions**.

**Verdict — reliability: Hooks > OTel > JSONL.** Primary Claude path: `PostToolUse` hook (matcher `Edit|Write|MultiEdit`) appending `{ts, session_id, tool_name, file_path, lines_added, lines_removed, cwd}` to a local ledger (`~/.devtrace/ledger.jsonl`); `SessionStart` hook for model; `Bash`-matched hook running `git rev-parse HEAD` after successful `git commit` to bind edits to a SHA. OTel = fleet/aggregation layer; JSONL = backfill/audit only.

## Gap 2 — Cursor

- **AI Code Tracking API** ([docs](https://cursor.com/docs/account/teams/ai-code-tracking-api)): **Alpha, Enterprise-only**. `/analytics/ai-code/commits` & `/changes`: `commitHash`, `userEmail`, `repoName`, `tabLinesAdded/Deleted`, `composerLinesAdded/Deleted`, `nonAiLinesAdded/Deleted`, per-change `source`/`model`. Tagged live in-editor, correlated to commit hash. Gaps: workspace-root repo only, uncertain terminal-commit capture.
- **Plan gating:** Teams/Business ($40/user/mo) = dashboard + CSV aggregates only, no per-commit API. Pro/individual = nothing.
- **Local:** `state.vscdb` undocumented; reverse-engineered `ai_code_hashes` + `scored_commits` table (`composerLinesAdded`, `humanLinesAdded`, `v1/v2AiPercentage`) cached locally even on non-Enterprise — viable but fragile, no contract, known breakage. Cursor emits trailer **`Co-authored-by: Cursor <cursoragent@cursor.com>`** on agent/composer commits (opt-out incomplete).
- **Verdict:** Cursor's quantitative attribution is a **gap DevTrace fills, not a threat**, for the Pro/Teams majority. Trailer = Tier-1 binary signal; `state.vscdb` = risky supplement only.

## Gap 3 — Standards & conventions

- **OTel GenAI semconv:** Development status, not Stable ([spec](https://opentelemetry.io/docs/specs/semconv/gen-ai/)). No coding-agent convention; no lines-of-code/diff attributes — use a custom `devtrace.*` namespace.
- **Git provenance is bifurcating:**
  - *Camp A — `Assisted-by: AGENT:MODEL` trailer* (RFC merged June 2026; adopted by Linux kernel, Fedora, Apache, LLVM, OpenTelemetry). Avoids `Co-authored-by` copyright-authorship implication.
  - *Camp B — Agent Trace* ([cursor/agent-trace](https://github.com/cursor/agent-trace), Cognition-led, Jan 2026): JSON line-level attribution in **git notes** (survives rebase/squash). Backers: Cognition, Cursor, Cloudflare, Vercel, Google Jules, Amp, OpenCode, Cline.

**Trailer table for the detector:**
| Tool | Pattern | Default |
|---|---|---|
| Claude Code | `Co-Authored-By: Claude <noreply@anthropic.com>` | On (`includeCoAuthoredBy:false` disables) |
| Copilot | `Co-authored-by: Copilot <…+Copilot@users.noreply.github.com>` | On in commit/PR flows |
| Cursor | `Co-authored-by: Cursor <cursoragent@cursor.com>` | On |
| Codex CLI | `Co-authored-by: Codex <noreply@openai.com>` (**medium confidence — verify empirically**) | Flagged |
| Gemini CLI | none fixed | — |
| Aider | author suffix `… (aider)`; `Co-authored-by: aider` via flag; `aider:` msg prefix | On (suffix) |
| `Assisted-by:` adopters | `Assisted-by:\s*([\w.\-]+):([\w.\-]+)` | Growing in FOSS |
| Agent Trace | `git notes` MIME `application/vnd.agent-trace.record+json` — **not in message** | Emerging |

DevTrace must support **both trailer-regex and a git-notes read path**.

## Gap 4 — Detection SOTA + honest limits

- **GitClear** does population-level structural trends (copy/paste vs moved lines, duplication +81%, 2-week churn +15%), across 623M changes — **not per-commit labels** ([source](https://www.gitclear.com/the_ai_code_quality_maintainability_gap)).
- **Academic 2024–26:** detectors collapse out-of-distribution — cross-model paraphrase F1 ~0.65–0.70; human editing costs 15–45 points; no ground-truth corpus exists (arXiv 2503.13733, 2507.21693, 2603.27130).
- **Git-only ceiling:** 180M-repo census (arXiv 2606.24429): **Copilot is nearly invisible in git history**; reliable detection "requires coordination with tool vendors." Fundamental, not an engineering gap. Velocity/burst heuristics unreliable in both directions.

**Confidence-tier scheme (never a single false-precision number):**
- **Tier 1 — Confirmed:** trailer / `Assisted-by:` / git-notes / vendor-API attested. Fact.
- **Tier 2 — Corroborated:** DevTrace hook / OTel observed the generation event. "Instrumented, not certain."
- **Tier 3 — Heuristic-inferred:** git-only signals. Qualitative band (low/med/high) with stated failure modes — never a point probability.
- **Tier 0 — Unknown/Undisclosed:** honest default for most history and all Copilot code. State explicitly.

## Gap 5 — Privacy-safe schema + data moat

**Precedent — DX AI Code Insights:** classify locally, "no source code ever leaves the machine," transmit only aggregated metrics + git metadata + confidence ([docs](https://docs.getdx.com/ai-code-insights/security-and-privacy/)). Hash IDs with a **per-install salt that never leaves the machine**; salted hashes remain **pseudonymous (not anonymous) under GDPR** (EDPS/AEPD).

**SEND:** `event_type` · `repo_id_hash` · `dev_id_hash` · `file_path_hash` (SHA-256(salt+value)) · `language` · `tool_id` · `model_id` · `session_id` · `lines_added/removed` · `lines_ai/human_attributed` · `survival_ratio` · `commit_timestamp` (hour/day truncated) · `confidence_tier` · `org_id`.
**NEVER SEND:** source/diffs/snippets · prompt/response text · raw paths/URLs/emails · clipboard · verbatim commit messages · the salt.

**GDPR:** legitimate interest (Art. 6(1)(f)) with balancing test, not employee consent. Default to team/repo aggregation, no per-dev leaderboards. **Germany: per-dev dashboards likely trigger works-council co-determination (§87(1) no.6 BetrVG)** — flag in enterprise sales. Public benchmark: k-anonymity floor k≈20–50 per published cut.

**Data-moat verdict — CONDITIONAL YES.** GitClear proves report-as-moat (annual report → TechCrunch/MIT TR pickup, 211M→623M changes). Works only if: proprietary scale not reconstructable from public GitHub; recurring methodologically-consistent cadence (annual, not one-off); "code survival via git blame" framing kept distinct from GitClear's churn/duplication; anonymization right so the report publishes freely.

## Recommended capture architecture (ranked)

| Rank | Tool | Primary surface | Tier |
|---|---|---|---|
| 1 | Claude Code | PostToolUse hook → local ledger; SessionStart (model); Bash hook (commit SHA) | 2 (+1 if trailer) |
| 1 | Any trailer-emitting tool | Trailer regex + git notes (Agent Trace) | **1** |
| 2 | Cursor Enterprise | AI Code Tracking API (team-tier connector) | 1 |
| 2 | Claude Code fleet | OTel lines_of_code + edit decisions | 2 aggregate |
| 3 | Cursor non-Ent, other IDEs | state.vscdb / JSONL scraping — labeled fragile fallback | 3 |
| — | Copilot & undisclosed | Git heuristics only | 3 or **0 (unknown)** |

**Cross-vendor principle confirmed:** git-level capture (trailers, notes, blame, survival) is exactly the layer vendors don't own — DevTrace's defensible ground.

**Caveats:** Codex CLI trailer string is medium-confidence (verify empirically); newer Claude Code hook events beyond the core dozen not independently re-verified.

*(Full source list in the agent report; key: code.claude.com/docs/en/hooks · cursor.com/docs/account/teams/ai-code-tracking-api · github.com/cursor/agent-trace · docs.kernel.org/process/coding-assistants.html · gitclear.com/the_ai_code_quality_maintainability_gap · arxiv.org/pdf/2606.24429 · docs.getdx.com/ai-code-insights/security-and-privacy/)*
