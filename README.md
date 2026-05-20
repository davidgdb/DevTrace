# DevTrace-AI 🚀

[![TypeScript](https://img.shields.io/badge/Language-TypeScript-blue.svg?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Zero-Dependencies](https://img.shields.io/badge/Dependencies-Zero-green.svg?style=flat-square)](https://www.npmjs.com/)
[![Build-Status](https://img.shields.io/badge/Build-Passing-brightgreen.svg?style=flat-square)]()
[![Tests-Status](https://img.shields.io/badge/Tests-100%25--Passing-brightgreen.svg?style=flat-square)]()
[![License](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

**DevTrace-AI** is an empirical developer-AI interaction telemetry framework. Written in strict, zero-dependency TypeScript, it captures, processes, and exports structured developer activity logs. Designed specifically for academic research in Human-AI Software Engineering (SWE-AI), it provides researchers with granular metrics on code complexity, LLM model attributes, correctness ratings, and longitudinal code survival rates—all without interrupting local IDE developer workflows.

---

## 📖 The Problem & The Solution

### The Empirical Telemetry Gap
As AI coding assistants (like Cursor, Claude Code, and GitHub Copilot) become standard in developer environments, software engineering researchers face a major challenge: **the lack of granular, high-fidelity empirical datasets mapping human-AI collaboration.** Traditional Git commit histories lose the prompt payloads, the specific LLM models utilized, the developer's qualitative rating of the AI's output, and whether the code compiled or passed tests immediately after the interaction. 

Existing solutions either require heavy IDE plugins, disrupt flow with invasive popups, or execute unsafe scripts that introduce Remote Code Execution (RCE) vectors when checking out untrusted repositories.

### The DevTrace-AI Solution
DevTrace-AI acts as a silent, background telemetry harness. Intercepting workspace state snapshots right before and after developer interactions, it aggregates Git histories, SQLite-based chat states, and local test results into a transaction-safe local JSONL database. 

```
                       [ DevTrace-AI CLI ]
                      /                  \
        [ Developer Commit ]         [ State Scraping ]
                |                            |
       (Post-Commit Hook)             - Claude Code JSON
                |                     - Cursor SQLite DB
        [ Safe Test Runner ]
                |
        (Trust Gated Exec) ----> [ Local JSONL Log ] ---> [ CSV Export ]
                                                          [ Churn/Survival ]
```

---

## 🌟 Key Features

* **Zero-Delay Background Hooking**: Installs non-blocking Git `post-commit` hooks that run asynchronously in a detached background subshell, keeping your terminal and Git GUI clients completely responsive.
* **Resilient State Scraping**: Extracts prompts and chat history directly from Claude Code's flat JSON logs and Cursor's global storage SQLite database. Automatically falls back to binary regex-based JSON scanners if SQLite command-line tools are missing.
* **Workspace Trust Gating**: Secures the host machine from RCE. Telemetry will not execute potentially malicious test suites (`npm test`, `pytest`, `cargo test`) in a cloned repository unless explicitly trusted via `devtrace trust`.
* **PID-Aware Transaction Locking**: Prevents database corruption during concurrent hook executions and manual annotations using a cooperative lock file backed by process health checks (PID validation) and non-blocking sync sleep.
* **Longitudinal Churn & Survival Metrics**: Traces code evolution over time via programmatic `git blame` scans, calculating exactly how much AI-generated code survives across subsequent commits.
* **Spreadsheet-Safe Data Exports**: Exports records to a standard CSV format with localized macro-injection filters (protecting against `=`, `+`, `-`, `@` formulas in string columns).
* **Academic Research Pack**: Includes a ready-to-use Python Pandas loader script for data science workflows.

---

## 🛠️ Installation & Setup

1. **Clone and Install Dependencies**:
   ```bash
   git clone git@github.com:davidgdb/DevTrace.git
   cd DevTrace
   npm install
   ```

2. **Compile TypeScript Code**:
   ```bash
   npm run build
   ```

3. **Verify the Integration Test Suite**:
   ```bash
   npm test
   ```

---

## 🚀 CLI Commands & Usage

DevTrace-AI provides a command-line interface to register hooks, trust projects, capture developer annotations, and perform analytical operations.

### 1. Initialize Git Telemetry Hook
To start tracking telemetry on your project repository:
```bash
node dist/index.js hook install
```
*This installs a local Git `post-commit` hook that executes DevTrace-AI in the background after every commit.*

### 2. Workspace Trust Controls (Security)
By default, DevTrace-AI skips test suite execution on new workspaces to prevent remote code execution. Enable test runner execution by marking the workspace as trusted:
```bash
# Trust the current directory
node dist/index.js trust

# Untrust the current directory
node dist/index.js untrust
```

### 3. Record Interactive Annotations
After committing AI-generated code, capture qualitative metrics using interactive CLI prompts (supporting Likert rating scales, complexity menus, and LLM model attributes):
```bash
node dist/index.js annotate
```
Alternatively, bypass the interactive prompt by using quick CLI flags:
```bash
node dist/index.js annotate \
  --correctness 5 \
  --completeness 4 \
  --effort 5 \
  --complexity medium \
  --model "Claude 3.5 Sonnet"
```

### 4. Check Current Status
Verify local storage state, git configurations, and workspace trust status:
```bash
node dist/index.js status
```

### 5. Calculate Code Churn & Survival
Scan the repository with Git blame analytics to track the survival rate of the code:
```bash
node dist/index.js churn
```

### 6. Export for Statistical Software (R/Python)
Generate a clean, structured CSV format of the local session logs:
```bash
node dist/index.js export
```
*The output CSV is written to `.devtrace/sessions.csv`.*

---

## 📊 Academic Research Integration

### Data Science Load Script (Pandas)
Academic researchers can import the generated JSONL database directly into a Pandas DataFrame using the provided Python utility script:

```python
# Location: scripts/load_devtrace.py
import pandas as pd
from scripts.load_devtrace import load_sessions_jsonl

# Load and automatically flatten nested data columns from the database directory
df = load_sessions_jsonl(".devtrace")
print(df.head())
```

### Export Schema Definitions

| Column Name | Data Type | Description |
| :--- | :--- | :--- |
| `id` | String | Unique UUID for the developer interaction session |
| `timestamp` | String (ISO) | Precise date and time of the event |
| `commitHash` | String (40-char) | The SHA-1 hash of the generated commit |
| `parentCommitHash`| String (40-char) | The SHA-1 hash of the parent commit |
| `aiTool` | String | Classified AI generator tool (`cursor`, `claude-code`, `copilot`, `none`) |
| `filesChanged` | Integer | Total count of modified/added files |
| `netLines` | Integer | Net code changes (`insertions - deletions`) |
| `changeType` | String | Semantic classification (`feature`, `bugfix`, `refactor`, `test`, `docs`) |
| `correctness` | Integer (1-5) | Likert scale rating of the generated code correctness |
| `survivalRate` | Float (0.0-1.0) | Ratio of AI lines surviving in the current HEAD branch |
| `notes` | String | Qualitative developer observations |

---

## 🛡️ Security & Auditing Model

* **Remote Code Execution (RCE) Guard**: A major vulnerability in git hooks is executing scripts defined in an untrusted repo. DevTrace-AI uses a Global Config whitelist stored outside the repository directory. No test runner commands are executed unless the workspace directory is whitelisted via `devtrace trust`.
* **Cooperative Lock Recovery**: Under concurrent write conditions, if a lock file is abandoned (e.g. process termination), DevTrace checks the holding process's PID. If the process is dead, the stale lock is automatically purged. To avoid TOCTOU races, lock files that are empty but modified within a 5-second window are protected to allow the writer process to write its PID.
* **Detached Subshell Execution**: Background hooks run via `(...) > /dev/null 2>&1 </dev/null &`. This redirects all file descriptors, ensuring Git client commands finish instantly without hanging on open stdout/stderr streams.
* **Sanitized CSV Outputs**: To prevent CSV formula injection attacks (e.g., executing shell scripts through spreadsheet formulas), DevTrace automatically prepends a single quote `'` to any string field starting with `=, +, -, @` before generating the CSV dataset.
* **macOS GUI Git Clients Warning**: Git GUI clients (VS Code, GitKraken, Sourcetree) do not run in interactive shells, meaning node managers like `nvm` or `fnm` are not on their `$PATH`. Because the post-commit hook redirects standard error to `/dev/null`, the hook will fail silently if `node` is not in the GUI's path. To resolve this, symlink your node binary to a standard system path:
  ```bash
  sudo ln -s $(which node) /usr/local/bin/node
  ```

---

## 📜 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
