import * as fs from 'fs';
import * as path from 'path';

/**
 * First-party Claude Code capture via hooks (tier-2 "instrumented").
 *
 * Design: docs/plans/03b-sota-capture-research-completion.md Gap 1.
 * Claude Code invokes hook commands with stdin JSON. PostToolUse adds
 * tool_name/tool_input/tool_response; no model is present there, so model
 * is captured once per session via SessionStart and joined on session_id
 * downstream (the ledger just records both event kinds; joining happens
 * at commit-correlation time if ever needed).
 *
 * Privacy commitment: this module NEVER writes prompt text, old/new string
 * contents, or transcript paths to disk — only counts and repo-relative
 * paths. See handleHookEvent() below for the exact fields persisted.
 *
 * Reliability commitment: this must never block or break Claude Code. Every
 * public entry point catches all errors, logs them to `.devtrace/hook.log`,
 * and the CLI wrapper (src/index.ts `claude-hook` command) always exits 0.
 */

export const CLAUDE_LEDGER_FILENAME = 'claude-ledger.jsonl';
export const CLAUDE_HOOK_LOG_FILENAME = 'hook.log';

/** One PostToolUse edit event recorded in the ledger. Metadata only. */
export interface LedgerEditEvent {
  kind: 'edit';
  ts: string; // ISO 8601, recorded at hook-invocation time
  sessionId: string;
  tool: string; // Claude Code tool_name, e.g. "Edit" | "Write" | "MultiEdit"
  filePath: string; // repo-relative path only
  linesAdded: number;
  linesRemoved: number;
}

/** One SessionStart event recorded in the ledger — carries the model name. */
export interface LedgerSessionStartEvent {
  kind: 'session-start';
  ts: string;
  sessionId: string;
  model: string | null;
}

export type LedgerEvent = LedgerEditEvent | LedgerSessionStartEvent;

/** Raw stdin JSON shape Claude Code sends to hook commands (fields we care about). */
interface RawHookPayload {
  session_id?: unknown;
  transcript_path?: unknown;
  cwd?: unknown;
  hook_event_name?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
  tool_response?: unknown;
  model?: unknown;
}

const EDIT_TOOL_NAMES = new Set(['Edit', 'Write', 'MultiEdit']);

/** Counts added/removed lines from a single string replacement (old -> new). */
function diffStringLines(oldStr: string, newStr: string): { added: number; removed: number } {
  const oldLines = oldStr.length > 0 ? oldStr.split('\n').length : 0;
  const newLines = newStr.length > 0 ? newStr.split('\n').length : 0;
  if (oldStr === '') {
    // Pure insertion (e.g. Write creating a new file, or Edit's old_string is empty).
    return { added: newLines, removed: 0 };
  }
  if (newStr === '') {
    return { added: 0, removed: oldLines };
  }
  // We don't have a real diff algorithm here (and don't want one — this is metadata-only,
  // not content analysis). Use a coarse line-delta: net line count change, split into
  // added/removed via the naive assumption that all old lines were replaced by all new lines.
  return { added: newLines, removed: oldLines };
}

/**
 * Computes {linesAdded, linesRemoved} for a PostToolUse Edit|Write|MultiEdit event from
 * tool_input, WITHOUT ever retaining the actual string contents.
 */
function computeLineDeltas(toolName: string, toolInput: Record<string, unknown>): { added: number; removed: number } {
  if (toolName === 'MultiEdit' && Array.isArray(toolInput.edits)) {
    let added = 0;
    let removed = 0;
    for (const edit of toolInput.edits) {
      if (!edit || typeof edit !== 'object') continue;
      const e = edit as Record<string, unknown>;
      const oldStr = typeof e.old_string === 'string' ? e.old_string : '';
      const newStr = typeof e.new_string === 'string' ? e.new_string : '';
      const d = diffStringLines(oldStr, newStr);
      added += d.added;
      removed += d.removed;
    }
    return { added, removed };
  }

  if (toolName === 'Edit') {
    const oldStr = typeof toolInput.old_string === 'string' ? toolInput.old_string : '';
    const newStr = typeof toolInput.new_string === 'string' ? toolInput.new_string : '';
    return diffStringLines(oldStr, newStr);
  }

  if (toolName === 'Write') {
    const content = typeof toolInput.content === 'string' ? toolInput.content : '';
    return { added: content.length > 0 ? content.split('\n').length : 0, removed: 0 };
  }

  return { added: 0, removed: 0 };
}

/** Resolves the repo-relative file path from tool_input, given the repo root. */
function resolveRelativeFilePath(toolInput: Record<string, unknown>, repoRoot: string): string | null {
  const filePath = typeof toolInput.file_path === 'string' ? toolInput.file_path : null;
  if (!filePath) return null;
  const rel = path.isAbsolute(filePath) ? path.relative(repoRoot, filePath) : filePath;
  // Never store paths that resolve outside the repo (defensive; shouldn't normally happen).
  if (rel.startsWith('..')) return null;
  return rel;
}

function appendLedgerLine(repoRoot: string, event: LedgerEvent): void {
  const devtraceDir = path.join(repoRoot, '.devtrace');
  const ledgerPath = path.join(devtraceDir, CLAUDE_LEDGER_FILENAME);
  fs.appendFileSync(ledgerPath, JSON.stringify(event) + '\n', 'utf8');
}

function logHookError(repoRoot: string, message: string): void {
  try {
    const devtraceDir = path.join(repoRoot, '.devtrace');
    if (!fs.existsSync(devtraceDir)) return; // not initialized here — nothing to log into
    const logPath = path.join(devtraceDir, CLAUDE_HOOK_LOG_FILENAME);
    const line = `[${new Date().toISOString()}] ${message}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // Logging must never throw either.
  }
}

/**
 * Handles one Claude Code hook invocation (already-parsed JSON payload).
 * Returns true if a ledger line was written, false if the event was a no-op
 * (uninitialized repo, unsupported event, malformed payload). Never throws —
 * all failures are caught internally and logged to .devtrace/hook.log.
 */
export function handleHookEvent(rawPayload: unknown): boolean {
  let repoRootForLogging = process.cwd();
  try {
    if (!rawPayload || typeof rawPayload !== 'object') return false;
    const payload = rawPayload as RawHookPayload;

    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
    repoRootForLogging = cwd;
    const sessionId = typeof payload.session_id === 'string' ? payload.session_id : '';
    const eventName = typeof payload.hook_event_name === 'string' ? payload.hook_event_name : '';

    if (!sessionId || !eventName) return false;

    // Only act if DevTrace is initialized in this repo (.devtrace/ exists). Otherwise silent no-op.
    const devtraceDir = path.join(cwd, '.devtrace');
    if (!fs.existsSync(devtraceDir) || !fs.statSync(devtraceDir).isDirectory()) {
      return false;
    }

    if (eventName === 'SessionStart') {
      const model = typeof payload.model === 'string' && payload.model ? payload.model : null;
      appendLedgerLine(cwd, {
        kind: 'session-start',
        ts: new Date().toISOString(),
        sessionId,
        model
      });
      return true;
    }

    if (eventName === 'PostToolUse') {
      const toolName = typeof payload.tool_name === 'string' ? payload.tool_name : '';
      if (!EDIT_TOOL_NAMES.has(toolName)) return false;

      const toolInput = payload.tool_input && typeof payload.tool_input === 'object'
        ? payload.tool_input as Record<string, unknown>
        : {};

      const relPath = resolveRelativeFilePath(toolInput, cwd);
      if (!relPath) return false;

      const { added, removed } = computeLineDeltas(toolName, toolInput);

      appendLedgerLine(cwd, {
        kind: 'edit',
        ts: new Date().toISOString(),
        sessionId,
        tool: toolName,
        filePath: relPath,
        linesAdded: added,
        linesRemoved: removed
      });
      return true;
    }

    return false;
  } catch (err) {
    logHookError(repoRootForLogging, `handleHookEvent error: ${(err as Error).message}`);
    return false;
  }
}

/**
 * Reads all stdin synchronously (hook commands run once and exit; Claude Code
 * waits for the process, so a blocking read is correct and simple here).
 */
export function readStdinSync(): string {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Entry point for the `devtrace claude-hook` CLI command. Reads stdin JSON,
 * dispatches to handleHookEvent, and NEVER throws — malformed input, missing
 * fields, or an uninitialized repo all resolve to a silent no-op so Claude
 * Code is never blocked or broken by DevTrace.
 */
export function runClaudeHookCli(): void {
  try {
    const raw = readStdinSync();
    if (!raw || !raw.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return; // malformed stdin: silent no-op, never crash
    }
    handleHookEvent(parsed);
  } catch {
    // Absolute last resort — never let this throw out of the CLI entry point.
  }
}
