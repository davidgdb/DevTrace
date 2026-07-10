import * as fs from 'fs';
import * as path from 'path';

/**
 * Claude Code local transcript capture.
 *
 * Real Claude Code transcripts live at:
 *   ~/.claude/projects/<slugified-cwd>/<session-uuid>.jsonl
 *
 * The slugification rule (verified empirically against a real ~/.claude/projects
 * tree, 2026-07-10): every character in the absolute cwd path that is not
 * `[A-Za-z0-9]` is replaced with `-`. This includes `/` (path separators),
 * `.` (e.g. a literal `.` path segment like `/orbit/.claude/...`), `_`
 * (confirmed: `claude_maxxing` -> `claude-maxxing`), and spaces (confirmed:
 * `virtual mouse` -> `virtual-mouse`). Consecutive special characters (e.g.
 * `/.` from a hidden-dir segment) collapse into consecutive `-` characters
 * (observed as literal `--`, i.e. no de-duplication of the separator).
 *
 * Example: /Users/david/Documents/DevTrace -> -Users-david-Documents-DevTrace
 *
 * WARNING: this on-disk transcript format is undocumented and has changed
 * between Claude Code versions in the past (see docs/plans/03b). Code here
 * is defensive by design: every field access is optional-chained, unknown
 * fields/line shapes are tolerated, and malformed JSON lines are skipped
 * rather than aborting the whole file.
 */

export interface ClaudePromptResult {
  /** The most recent user prompt text found for this repo's sessions. */
  promptText: string;
  /** Model name reported by the assistant turns in the session, if any. */
  model: string | null;
  /** Claude Code session UUID (also the transcript file's basename). */
  sessionId: string;
  /** Absolute path to the transcript file the result was extracted from. */
  transcriptPath: string;
  /** mtime (ms since epoch) of the transcript file at read time. */
  mtimeMs: number;
}

interface RawJsonlLine {
  type?: unknown;
  message?: {
    role?: unknown;
    content?: unknown;
    model?: unknown;
  };
  sessionId?: unknown;
  timestamp?: unknown;
  cwd?: unknown;
}

/**
 * Slugifies an absolute path into the directory-name form Claude Code uses
 * under ~/.claude/projects/. See module doc comment for the verified rule.
 */
export function slugifyCwd(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

export class ClaudeCaptureSource {
  /** Base directory containing per-project transcript folders. Injectable for tests. */
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    if (baseDir) {
      this.baseDir = baseDir;
    } else {
      const homeDir = process.env.HOME || process.env.USERPROFILE || '';
      this.baseDir = homeDir ? path.join(homeDir, '.claude', 'projects') : '';
    }
  }

  /**
   * Resolves the transcript directory for a given repo working directory.
   * Returns null if it can't be resolved (no home dir) or doesn't exist.
   */
  private resolveProjectDir(cwd: string): string | null {
    if (!this.baseDir) return null;
    const dir = path.join(this.baseDir, slugifyCwd(cwd));
    if (!fs.existsSync(dir)) return null;
    return dir;
  }

  /**
   * Finds the most recently modified transcript (*.jsonl) for the given cwd,
   * optionally bounded to files modified within `maxAgeMs` of now (recency
   * window, e.g. to correlate a capture with a just-made commit).
   */
  private findLatestTranscript(cwd: string, maxAgeMs?: number): { filePath: string; mtimeMs: number } | null {
    const projectDir = this.resolveProjectDir(cwd);
    if (!projectDir) return null;

    let entries: string[];
    try {
      entries = fs.readdirSync(projectDir);
    } catch {
      return null;
    }

    const candidates: { filePath: string; mtimeMs: number }[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.jsonl')) continue;
      const filePath = path.join(projectDir, entry);
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) continue;
        candidates.push({ filePath, mtimeMs: stat.mtimeMs });
      } catch {
        // Skip files that vanish/error between readdir and stat.
      }
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const newest = candidates[0];

    if (maxAgeMs !== undefined && Date.now() - newest.mtimeMs > maxAgeMs) {
      return null;
    }

    return newest;
  }

  /**
   * Extracts the plain text of a user/assistant `message.content` field,
   * which may be a raw string or an array of content blocks (text,
   * tool_result, thinking, etc). Unknown block shapes are ignored.
   */
  private static extractText(content: unknown): string {
    if (typeof content === 'string') {
      return content;
    }
    if (Array.isArray(content)) {
      const parts: string[] = [];
      for (const block of content) {
        if (block && typeof block === 'object') {
          const b = block as Record<string, unknown>;
          if (b.type === 'text' && typeof b.text === 'string') {
            parts.push(b.text);
          }
          // tool_result / tool_use / thinking blocks intentionally skipped:
          // they aren't the human-authored prompt text we want to surface.
        }
      }
      return parts.join('\n');
    }
    return '';
  }

  /**
   * Parses a transcript JSONL file and extracts the latest user prompt text
   * plus the most recently observed assistant model name. Tolerates
   * malformed lines by skipping them.
   */
  private static parseTranscript(filePath: string): { promptText: string; model: string | null; sessionId: string } | null {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      return null;
    }

    const lines = raw.split('\n');
    let latestUserPrompt = '';
    let latestUserTimestamp = -Infinity;
    let latestModel: string | null = null;
    let latestModelTimestamp = -Infinity;
    let sessionId = '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let parsed: RawJsonlLine;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Malformed line: skip and keep going (format is unstable by design).
        continue;
      }

      if (!parsed || typeof parsed !== 'object') continue;

      if (typeof parsed.sessionId === 'string' && parsed.sessionId) {
        sessionId = parsed.sessionId;
      }

      const ts = typeof parsed.timestamp === 'string' ? Date.parse(parsed.timestamp) : NaN;
      const tsOrOrder = Number.isNaN(ts) ? 0 : ts;

      if (parsed.type === 'user') {
        const content = parsed.message?.content;
        // Only treat string or block-array content with actual text as a
        // real user-authored prompt; tool_result-only turns extract to ''
        // and are skipped so we don't surface tool output as "the prompt".
        const text = ClaudeCaptureSource.extractText(content);
        if (text && tsOrOrder >= latestUserTimestamp) {
          latestUserTimestamp = tsOrOrder;
          latestUserPrompt = text;
        }
      } else if (parsed.type === 'assistant') {
        const model = parsed.message?.model;
        if (typeof model === 'string' && model && tsOrOrder >= latestModelTimestamp) {
          latestModelTimestamp = tsOrOrder;
          latestModel = model;
        }
      }
    }

    if (!latestUserPrompt) return null;

    return { promptText: latestUserPrompt, model: latestModel, sessionId: sessionId || path.basename(filePath, '.jsonl') };
  }

  /**
   * Public API: returns the latest user prompt + model + session id for
   * THIS repo (cwd-correlated via the slugified project dir), or null if
   * unavailable. `maxAgeMs`, if given, only considers transcripts modified
   * within that window of now (e.g. to correlate with a just-made commit).
   */
  getLatestPrompt(cwd: string, maxAgeMs?: number): ClaudePromptResult | null {
    const latest = this.findLatestTranscript(cwd, maxAgeMs);
    if (!latest) return null;

    const parsed = ClaudeCaptureSource.parseTranscript(latest.filePath);
    if (!parsed) return null;

    return {
      promptText: parsed.promptText,
      model: parsed.model,
      sessionId: parsed.sessionId,
      transcriptPath: latest.filePath,
      mtimeMs: latest.mtimeMs
    };
  }
}
