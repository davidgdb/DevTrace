# DevTrace

**Know what your AI code actually costs you.** DevTrace is a local-first CLI that scans your git history and tells you what share of your codebase is AI-authored — and how much of it actually survived.

```bash
npx @devtrace-ai/cli init
```

![devtrace init scanning a repo and revealing AI code survival numbers](https://raw.githubusercontent.com/davidgdb/DevTrace/main/assets/devtrace-init.gif)

Or from source:

```bash
git clone https://github.com/davidgdb/DevTrace.git devtrace
cd devtrace
npm install
npm run build
node dist/index.js init
```

`init` installs a git post-commit hook for forward capture, then retro-scans your last 90 days of commit history and shows you the reveal box below in seconds. Nothing leaves your machine.

## The reveal

```
┌─ Your AI code, last 90 days ─────────────────────────
│   AI-authored commits:        42  (31% of 134 commits)
│   AI lines still at HEAD:      68%  ← lines still attributed to their original commit at HEAD
│   Human lines still at HEAD:   81%
│   By tool:
│      Claude       71% survival  (28 commits)
│      Cursor        52% survival  (14 commits, 3 unknown)
│   AI lines rewritten since:    ~1,204
└──────────────────────────────────────────────────────────────
  → devtrace status         see traced session count
  → devtrace report         full breakdown (DEVTRACE_LOG.md)
  → devtrace churn          re-run windowed survival later
```

Numbers above are illustrative, not sample data from a real run.

## How detection works

DevTrace is trailer-first: it only claims high confidence when git gives it hard evidence, and says so honestly when it doesn't.

| Tier | Meaning | Confidence | Basis |
|---|---|---|---|
| 1 — Confirmed | Commit trailer / co-author line (e.g. `Claude`, `Cursor`, `Copilot-Agent-Logs-Url`) | 0.95 | Fact, not inference |
| 2 — Instrumented | DevTrace's own Claude Code hook observed the edits behind the commit (`devtrace claude-install`) | 0.85 | Observed generation, not vendor-attested |
| 3 — Heuristic | Commit velocity (<45s after parent, >20 lines) or greenfield diff shape (150+ insertions, 0 deletions) | capped at 0.5, labeled `unknown-ai` | Weak prior, never proof |
| 0 — Unknown | No signal either way | 0.3 | Honest "we don't know" — never fabricated as human |

**Limits, honestly stated:** tools that don't leave a commit trailer (Copilot in most default configurations, plain inline completions, etc.) are nearly invisible to git-history analysis — DevTrace can only see what git records. Tier 3 heuristics are weak statistical priors that can misfire on `--amend`, squashes, rebases, or vendored code drops; they are never presented as certainty.

## Privacy

100% local. All session data is stored as JSONL on your own disk (`.devtrace/` by default). No network calls, no telemetry, no accounts. Only commit metadata (hashes, diff stats, timestamps, detected tool/confidence) is captured — never your source code or prompt content unless you explicitly annotate a session with it.

## Commands

| Command | What it does |
|---|---|
| `devtrace init` | Install the git hook, write default config, run the retroactive scan |
| `devtrace scan [--fast] [--since <n>d]` | Re-run the retroactive scan only. `--fast` skips the git-blame survival pass (numstat-only); `--since 30d` narrows the window (default 90 days) |
| `devtrace status` | Show trust state, hook status, and traced session count (also the default with no subcommand) |
| `devtrace report [--out <path>]` | Rebuild `DEVTRACE_LOG.md` and generate a self-contained HTML report (`.devtrace/report.html`) |
| `devtrace card [--out <path>]` | Generate a shareable SVG scorecard (`.devtrace/card.svg`, social-card ratio) |
| `devtrace digest [--since <n>d]` | Print + write a markdown digest of the last 7 days (`.devtrace/digest.md`) |
| `devtrace churn` | Retroactively recompute code survival rates via `git blame` |
| `devtrace export` | Export the session dataset to CSV (injection-sanitized) |
| `devtrace annotate [--id <id>] [--correctness N] [--completeness N] [--effort N] [--prompt ...] [--notes ...] [--model ...] [--complexity ...]` | Rate/annotate the last session, or mark it human-only |
| `devtrace trust` / `devtrace untrust` | Allow or block this workspace from running its configured test command on commit |
| `devtrace uninstall` | Remove the post-commit hook |
| `devtrace claude-install` / `claude-uninstall` | Add/remove the Claude Code hook integration (tier-2 capture, metadata only — never prompt text) |

## Status

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![tests](https://img.shields.io/badge/tests-node--test-lightgrey)

Zero runtime dependencies. Not yet published to npm.

30-day windowed survival is measured honestly: commits younger than 30 days report "window still open", never a fabricated number.

## Roadmap (planned, not yet built)

- PNG export for the scorecard card (WASM rasterizer, opt-in — the core stays zero-dependency)
- Team dashboard across multiple repos/contributors

## Contributing

Issues and PRs welcome. Build with `npm run build`, test with `npm test` (`node --test`). No dependencies to keep the CLI auditable — please keep it that way.

## License

MIT — see [LICENSE](LICENSE).
