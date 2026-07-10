# DevTrace

Local-first CLI (`@devtrace-ai/cli`) that scans git history and measures how
much AI-generated code survives 30 days. Zero runtime dependencies, all data
stays on disk in `.devtrace/`.

## Commands

- `npm run build` — compile TypeScript (`tsc`) to `dist/`
- `npm test` — `node --test dist/tests/*.test.js` (build first)
- `node dist/index.js <cmd>` — run the CLI locally (`npm run trace` alias)
- `npm pack` — build the publish tarball (check contents before `npm publish`)

## Architecture map (`src/`)

- `cli.ts` / `index.ts` — command entrypoint and dispatch
- `core/scan.ts` — retroactive scan engine (walks git history)
- `core/survival.ts` — windowed 30-day survival scoring
- `detector.ts` — tiered AI-authorship detection (trailer/instrumented/heuristic/unknown)
- `capture/trailers.ts` — tier-1 commit trailer / co-author parsing
- `capture/claude.ts`, `claude-hooks.ts`, `claude-hook-install.ts`, `claude-correlate.ts` — tier-2 Claude Code hook capture and correlation
- `git.ts` — git plumbing (log, blame, numstat)
- `hooks.ts` — post-commit hook install/uninstall
- `analyzer.ts` / `metrics.ts` — aggregation and derived stats
- `reporter.ts` / `html_report.ts` — `DEVTRACE_LOG.md` + HTML report generation
- `card.ts` — SVG scorecard generation
- `digest.ts` — markdown activity digest
- `storage.ts` — JSONL session persistence (`.devtrace/`)
- `config.ts` — config file read/write
- `chat.ts` — annotate/rate session flow
- `ignore.ts` — ignore-pattern handling
- `types.ts` — shared types

## Source of truth

- `docs/plans/` — engineering plans (capture research, architecture audit)
- `RESEARCH.md` — detection/survival methodology
- Product/GTM planning docs are kept outside this repo (private, local-only)

## Conventions

- TypeScript strict mode
- Tests: `node:test`, live in `src/tests`, compiled to `dist/tests`, excluded from the npm tarball (`!dist/tests` in `package.json` `files`)
- **Honest-semantics rule**: never fabricate a survival number. `unknown` and `window-open` are first-class states, not edge cases to paper over — this applies to detection confidence and to windowed survival alike
- Update `CHANGELOG.md`: add an entry under `[Unreleased]` for every feature/fix commit

## State

Phase 1 complete. `@devtrace-ai/cli@1.0.0` published to npm (2026-07-10);
`npx @devtrace-ai/cli init` verified against the public registry.
Launch checklist lives outside this repo (private, local-only).
