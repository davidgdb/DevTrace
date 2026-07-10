# DevTrace Architecture Audit & Phased Build Plan
*(Opus principal-architect agent, 2026-07-10. Analysis only — no files modified. Findings cite file:line against the current tree.)*

## 0. Executive Summary

DevTrace is a genuinely well-structured ~2,400-line zero-dependency TypeScript CLI. Engineering fundamentals are better than average: clean module separation, `spawnSync`-with-arg-arrays (no shell injection), PID-based lock recovery, CSV-injection sanitization, trust-gate before executing untrusted test suites. Preserve that.

But it is built as an **academic instrument that captures forward from install**, and the product strategy requires a **retroactive survival reveal in under 5 minutes** — which inverts the core data flow. Confirmed defects:
- **Claude capture is broken.** `src/chat.ts:67` reads `~/.claude/conversations/*.json` — directory doesn't exist; real transcripts live at `~/.claude/projects/**/*.jsonl` (verified empirically). Every Claude auto-capture silently returns null.
- **No LICENSE file** despite `README.md:176` linking it and the MIT badge at `README.md:7`. Launch blocker for an MIT-OSS strategy.
- **Not npx-shippable today:** not on npm, `bin` points at unbuilt `dist/`, README instructs clone-and-compile, no CI.

## 1. Audit Findings

### 1.1 Packaging & distribution (blocks the entire GTM)
| # | Sev | Finding | Location |
|---|---|---|---|
| P1 | **Blocker** | Not on npm; `npx devtrace` (the entire activation story) cannot work | `package.json:2` |
| P2 | **Blocker** | `bin` → `./dist/index.js` but no `files` field, no `prepare`/`prepublishOnly` build hook — naive publish ships nothing/stale | `package.json:7-9` |
| P3 | High | Shebang in `src/index.ts:1` survives tsc but nothing guarantees executable bit on published file | `package.json:8` |
| P4 | High | README install flow is clone→build→`node dist/index.js` — contradicts the product first-run spec | `README.md:52-80` |
| P5 | Med | Hook falls back to `npx devtrace` → network/registry hit on every commit, offline-fragile | `src/hooks.ts:16-23` |
| P6 | Med | No `engines` pin; no `files`/`.npmignore` allowlist | `package.json` |

### 1.2 The retroactive-scan gap (most important product defect)
- Only writes one session per post-commit invocation (`src/index.ts:66-163`); no path walks existing history. `churn` (`src/index.ts:306-374`) iterates only sessions already in JSONL — fresh install processes zero commits. Aha-number is days away.
- Good news: `AIDetector.detect` (`src/detector.ts:25`) and `MetricsClassifier.classify` (`src/metrics.ts:13`) are pure functions — reusable by a retro-scanner with no refactor.

### 1.3 Chat scraping — fragile, Claude broken
| # | Sev | Finding | Location |
|---|---|---|---|
| C1 | **Blocker** | Wrong Claude path (see above) | `src/chat.ts:67-68` |
| C2 | High | Parser expects `parsed.events[]` — not Claude Code's JSONL shape; wouldn't parse even at the right path | `src/chat.ts:32-46` |
| C3 | High | "Latest globally-modified file" heuristic links unrelated projects' sessions to this repo's commits | `src/chat.ts:73-87` |
| C4 | High | Cursor: newest-chat-blindly (`chats[chats.length-1]`) + undocumented `workbench.panel.chatSidebar` key — cross-repo contamination, breaks any release | `src/chat.ts:138,157-173` |
| C5 | Med | Binary latin1 brace-scan fallback mis-slices on nested quotes; silent on failure | `src/chat.ts:195-250` |
| C6 | Med | Prompt bodies stored verbatim (`annotation.promptText`) — no metadata-only mode; conflicts with privacy promise | `src/index.ts:129-136,154` |

### 1.4 Detection heuristics — low accuracy, will be attacked on HN
- Three weak signals (`src/detector.ts`): message regex (`:11-20`), **45s commit-interval** velocity (`:53`), greenfield density >150 ins/0 del (`:70`).
- 45s heuristic: false positives on `--amend`/squash/typo commits; false negatives on careful AI sessions; rebases rewrite the timestamps it depends on (`:49-51`).
- **Incoherent confidence math** (`src/detector.ts:81-84`): `confidence < 0.3` → `tool='none'`, `confidence = 1.0 - confidence` — a zero-evidence commit reports **1.0 confidence it's human**. Fabricated certainty; must fix before inviting scrutiny.
- Correct primary signal: **git commit trailers** (`Co-authored-by: Copilot/Claude`, `Agent-Logs-Url`) as the high-confidence tier; velocity/density demoted to labeled weak priors.

### 1.5 Churn/survival engine — correctness & performance
- Survival = counting HEAD-blame lines starting with session hash (`src/index.ts:332,340`). Problems: conflates *rework* with *any subsequent edit* (reformat kills "survival"); fragile string-prefix match on porcelain output; **no time window** — `modifiedWithin1Day/7/30` booleans (`src/types.ts:114-120`) are derived from one number via arbitrary thresholds (`src/index.ts:357-359`), so the 30-day survival RQ isn't actually measured.
- Performance: one `git blame` per file per session — O(commits × files) full-file blames. Redesign in §2.3.

### 1.6 Test suite — honest coverage
Hand-rolled single-file script (`src/tests/index.ts`), custom assert, exits on first failure, prints a false "100% of integration checks validated" (`:216`; README badge `README.md:6` equally false). Real coverage: storage/locking best-covered (incl. real concurrency test), git-diff and trust reasonable (but trust tests **pollute the real `~/.devtrace`**), detector/classifier token coverage only. **Zero tests** for: `chat` (the broken module — which is why the defect shipped), `test_runner` regexes, `hooks` install/uninstall, retro-scan (doesn't exist). ~40% of modules have real assertions. No CI.

### 1.7 Cross-platform & error handling
- macOS GUI-client failure mode: hook stderr → `/dev/null` (`src/hooks.ts:23`) = **invisible failures**; README's fix is `sudo ln -s node /usr/local/bin` — hostile ask.
- `#!/bin/sh` + detached subshell won't run on native Windows (undocumented).
- `sleepSync` spin-loop fallback burns a core (`src/storage.ts:35-42`).
- `execSync` test runner has **no timeout** — hanging suite leaks a node process (`src/test_runner.ts:57`).
- Many silent `catch {}` (`src/chat.ts:130,148,176`, `src/git.ts:28,63,75`) — no debug/verbose mode to diagnose capture failures.
- `diff-tree` rename lines (`R100 old new`) not parsed — renamed files miscounted (`src/git.ts:132-144`).

### 1.8 Misc
- `MetricsAnalyzer.reworkRate` silently 0 until `churn` run (`src/analyzer.ts:158,171-173`).
- `status` output drift vs. actual commands; academic framing in CLI copy must go.

## 2. Target Architecture

### 2.1 Principles (solo maintainer)
1. **Local-first, zero-dep core stays zero-dep** — it's the trust/security asset. Only the cloud tier takes a managed stack.
2. **Capture priority:** (1) git commit trailers = primary, high-confidence, cross-tool; (2) first-party local surfaces (Claude Code hooks/OTel); (3) scraping = clearly-labeled fragile fallback.
3. **Forkable = free; moat = cross-repo dataset + team accounts.** Sync/aggregation is a clean server boundary.

### 2.2 Module target shape
```
devtrace (npm, bin: devtrace)
├── core/      git.ts (+rename/trailer parsing) · detector.ts (REWRITE: trailer-first tiers)
│              classifier.ts · survival.ts (NEW) · scan.ts (NEW retro-scan) · storage.ts (+batch)
├── capture/   trailers.ts (NEW primary) · claude.ts (FIX: ~/.claude/projects/**/*.jsonl, cwd-correlated)
│              cursor.ts (fallback, relabeled) · hooks-claude.ts (Phase 1)
├── commands/  init.ts (retro-scan + reveal + card) · report.ts · card.ts · digest.ts · sync.ts (P2)
├── render/    Phase 1 HTML/SVG templates (no runtime deps)
└── index.ts   arg router
```

### 2.3 Retroactive scan engine (performance-critical design)
**Goal:** 90 days classified + survival in minutes on a large repo. Do NOT blame per-file-per-commit.

**Pass 1 — one streamed subprocess:** `git log --since="90 days ago" --no-merges --numstat --format=...` → per commit: hash, author, ISO date, parents, message+trailers, numstat. Run detector (trailer-first) + classifier in memory. No per-commit spawns. Gives AI%, by-tool split instantly.

**Pass 2 — blame current HEAD once per still-existing touched file, reverse-attribute:** map each surviving line's blame hash into `Map<commitHash, survivingLineCount>`; `survivalRate(C) = survivingLines[C] / insertions(C)`. O(files-alive) blames, amortized across all window commits. Guards: only files with ≥1 window-commit; `IgnoreFilter` for vendored/generated; skip files > N MB (mark `survival: unknown`); `--since` bound on blame; concurrency pool of `spawn` sized to `os.cpus()`.

**UX:** `--fast` = numstat-only (instant); default shows AI% immediately, fills survival with a progress bar. Batch-append via existing `StorageManager.saveAllSessions` (`src/storage.ts:160`) — one locked write.

**Windowed 30-day survival** (fixes §1.5 semantics) is a Phase-1 refinement; Phase 0 ships HEAD-survival labeled precisely ("lines still attributed to their original AI commit at HEAD").

### 2.4 Capture layer
- **trailers.ts (primary, conf ≥0.95):** `Co-authored-by:` (Copilot numeric-bot + copilot@github.com; Claude), `Agent-Logs-Url`. Free from Pass-1 log.
- **claude.ts (fixed fallback):** glob `~/.claude/projects/<encoded-cwd>/*.jsonl` (dir = cwd with `/`→`-`), parse JSONL per line, correlate by repo path (fixes C1–C3).
- **cursor.ts:** keep SQLite logic behind a `--scrape` flag, labeled fragile, repo-correlated where possible.
- **Phase 1:** Claude Code PostToolUse hook writes structured events into `.devtrace/` — no scraping.
- **Privacy:** `--metadata-only` (default for sync) stores hashes/counts, not prompt bodies (fixes C6).

### 2.5 Report + card (Phase 1)
- `devtrace report` → single self-contained HTML file, hand-rendered template strings, zero runtime deps.
- Shareable card: SVG-first (dependency-free); PNG via **WASM** rasterizer (`@resvg/resvg-wasm`) only on `card --png`. Never `sharp`/`node-canvas` (native builds break npx installs).

### 2.6 Cloud stack (Phase 2) — solo-runnable
| Concern | Choice | Why |
|---|---|---|
| Edge API + auth | Cloudflare Workers | Scales to zero, free tier, one `wrangler deploy` |
| DB | Cloudflare D1 (or Turso) | SQLite mental model, zero infra |
| Auth | Magic-link via Workers + signed tokens | No password store, lowest friction |
| Payments | Stripe Checkout + Customer Portal + webhooks | Per-seat maps to $15 Team tier |
| Email (magic link + digest) | Resend/Postmark | Simplest APIs |
| Dashboard | SvelteKit (or Next) on Cloudflare Pages | Same platform, one bill |
| Object storage | R2 | Zero egress for the benchmark dataset |

Single-vendor (Cloudflare) + Stripe. CLI stays dumb: `devtrace sync` POSTs metadata-only JSON to one Worker endpoint. The moat lives server-side.

## 3. Phased Plan

### Phase 0 — Shippable OSS CLI (overnight, AI-agent-completable)

**Exit criteria:**
- `npx devtrace@latest init` works from a clean machine and prints a survival reveal < 5 min.
- Claude capture reads the correct path, covered by a fixture test.
- LICENSE (MIT) present; README product-audience; badges truthful.
- Real test framework; **GitHub Actions CI green on macOS + Linux, Node 18/20/22**.
- P1–P5, C1–C2, detector confidence bug fixed.
- `npm publish --dry-run` tarball clean (dist + LICENSE + README only).

**7 tasks, each for one Sonnet agent, ≤3 files, minimal overlap. T0.1 first; T0.2–T0.6 parallelizable; T0.7 last.** `package.json` owned by T0.1; `src/index.ts` router wiring owned by T0.3.

- **T0.1 — npm packaging/bin/npx/publish hygiene** *(package.json, tsconfig.json, .npmignore)*: rename to `devtrace` (fallback `@devtrace/cli`), `files` allowlist, `engines >=18`, `prepare: tsc`, postbuild chmod 0755, fix hook to resolve absolute binary path at install (no npx-per-commit). Accept: `npm publish --dry-run` clean; `npm pack` tarball installs, `devtrace status` runs in temp dir.
- **T0.2 — LICENSE + truthful badges** *(LICENSE + 2 README lines)*: MIT LICENSE. Accept: `test -f LICENSE && grep -q MIT LICENSE`.
- **T0.3 — Retro-scan MVP + init reveal** *(src/core/scan.ts, src/core/survival.ts, index.ts wiring)*: Pass-1/Pass-2 per §2.3, `--fast`, progress bar, reveal box, batch write. Accept: fixture repo with dated commits incl. `Co-authored-by: Claude` trailers → expected classification counts + survival; <5 min on 90-day repo.
- **T0.4 — Fix Claude capture** *(src/capture/claude.ts)*: correct path, JSONL parsing, cwd correlation, graceful null. Accept: fixture-driven tests, no real home-dir access.
- **T0.5 — Detector rewrite: trailer-first tiers + confidence fix** *(src/detector.ts, src/capture/trailers.ts)*: trailers conf ≥0.95; velocity/greenfield as labeled weak priors; no-evidence → `none` with conf ≤0.3 (not 1.0); `reasons[]` names the tier. Accept: unit tests over trailer/velocity/greenfield/none synthetic commits.
- **T0.6 — Real test suite + CI** *(migrate src/tests/ to `node:test`, .github/workflows/ci.yml)*: zero-dep runner, env-override home dir (stop polluting `~/.devtrace`), add chat/test_runner/hooks/scan coverage. CI matrix {macos, ubuntu} × node {18,20,22}. Accept: `npm test` per-test reporting, exits 0; Actions green.
- **T0.7 — Product README rewrite** *(README.md, last)*: positioning A, `npx devtrace init` hero, honest badges (real CI badge), RESEARCH.md → /research credibility note. Accept: quickstart has no clone/build; links resolve.

### Phase 1 — First-party capture + report + card + digest (week 1–2)
Exit: `devtrace report` (self-contained local HTML); `devtrace card` (SVG + `--png` WASM); Claude Code PostToolUse hook capture (scraping = labeled fallback); `devtrace digest`; **windowed 30-day survival** replacing threshold heuristic.

### Phase 2 — Cloud sync + team dashboard + Stripe (week 3–6)
Exit: metadata-only-by-default `devtrace sync` → Worker + D1 behind magic-link; team dashboard rollups (repo/dev/tool); Stripe Checkout/Portal with Pro $12 / Team $15-seat gating; Monday digest email; org-enforced metadata-only. Plan-gate before building.

## 4. Definition of Done — "Production-Ready OSS CLI"

**Distribution:** npm-published; `npx devtrace@latest init` on clean machine; bin+shebang+exec bit; clean tarball; engines ≥18, works 18/20/22.
**Core promise:** retro-scan survival number < 5 min (instant `--fast`); Claude capture correct + repo-correlated; trailer-first detector, no fabricated confidence.
**Quality:** `node:test` runner, per-test reporting, no real-home writes; ≥1 meaningful assertion for git/detector/classifier/scan/survival/storage/chat/test_runner/hooks; CI green {macOS, Linux} × {18,20,22}.
**Cross-platform:** macOS+Linux supported; hook failures produce diagnosable messages + `devtrace status` hook health; Windows documented unsupported (not silently broken).
**Docs/licensing:** MIT LICENSE; product README, no false badges; `--help`/`status` accurate.
**Versioning:** semver, CHANGELOG.md, git tag matches published version.

## Key risks before building
1. **Detection accuracy is the credibility linchpin.** Ship the 45s heuristic as anything but a labeled weak prior and the "we measured X" narrative collapses under HN scrutiny. Trailer-first (T0.5) non-negotiable.
2. **Survival semantics.** "Blamed-to-C == survived" conflates rework with any edit; label the number precisely; windowed survival in Phase 1.
3. **npx dies on native deps.** Zero-dep core; WASM-only rasterization.
4. **Retro-scan perf on huge monorepos** decides the <5-min promise — HEAD-blame-once + size guards + `--fast`; benchmark on a large real repo pre-launch.

*Verification note: agent read all 15 src/*.ts files + configs + strategy docs; empirically confirmed `~/.claude/conversations` absent and `~/.claude/projects/**/*.jsonl` present, and LICENSE missing; env Node v26.4.0, git 2.50.1. No files modified.*
