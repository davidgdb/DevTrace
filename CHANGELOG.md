# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added

- Reveal-box demo GIF in README (`assets/devtrace-init.gif`), rendered from a real
  first-run on this repo via `vhs assets/devtrace-init.tape`
- Public methodology page (`docs/research/`) served via GitHub Pages — RESEARCH.md
  repurposed as the launch credibility asset, updated to the shipped tier system and
  tri-state windowed survival, with runnable CSV analysis recipes
- Launch prep: own-repo survival numbers recorded (tracked privately, outside this repo)

## [1.0.0] - 2026-07-10

First public release. Local-first CLI measuring how much AI-generated code
survives 30 days, published as `@devtrace-ai/cli`.

### Added

**Phase 0 — shippable CLI**
- `devtrace init`: install git post-commit hook, write default config, run retroactive scan
- Retroactive scan engine (`devtrace scan`) with survival attribution via `git blame`
- Trailer-first tiered AI detection: confirmed commit trailers/co-authors (tier 1), instrumented
  capture (tier 2), commit-velocity/greenfield heuristics capped at low confidence (tier 3),
  and honest "unknown" (tier 0) — never fabricated as human
- `devtrace status`, `devtrace churn`, `devtrace export` (CSV, injection-sanitized)
- `devtrace annotate` for correctness/completeness/effort/model/complexity ratings
- `devtrace trust` / `untrust` gating for commit-time test execution
- npm packaging for `npx` distribution, hook path resolution, MIT license
- Migrated test suite to `node:test`, isolated home dir, CI matrix
- Product README with survival-scorecard positioning and honest-detection badges

**Phase 1 — reporting layer, windowed survival, Claude Code capture**
- `devtrace report`: rebuilds `DEVTRACE_LOG.md` and generates a self-contained HTML report
- `devtrace card`: shareable SVG scorecard (social-card ratio)
- `devtrace digest`: markdown digest of recent activity (`--since <n>d`)
- Windowed 30-day survival scoring with explicit window-open/unknown semantics — commits
  younger than 30 days report "window still open" rather than a fabricated survival number
- First-party Claude Code capture via hooks (`devtrace claude-install` / `claude-uninstall`):
  tier-2 instrumented detection observing edits behind a commit, metadata only, never prompt text
- Claude Code capture correlation fixes: correct transcript path, JSONL parsing, repo correlation

### Fixed
- CLI command / Python script mismatches, subdirectory execution issues
- Unused variables and CSV injection in branch names

### Security
- Sanitized CSV export against formula/command injection
