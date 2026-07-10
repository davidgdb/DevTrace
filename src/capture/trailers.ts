import { AITool } from '../types';

/**
 * A confirmed AI-provenance signal parsed from a commit message or author identity.
 * Pattern names are stable strings used in DetectionResult.reasons (e.g. "trailer:claude-code").
 */
export interface TrailerMatch {
  tool: AITool;
  model?: string;
  pattern: string;
  /** Set when the mapping is a best-effort guess rather than a vendor-confirmed string. */
  unverified?: boolean;
}

/**
 * Parses git commit trailers and known message conventions for AI-provenance signals.
 * Pure functions — no git calls, no I/O. See docs/plans/03b Gap 3 trailer table.
 */
export class TrailerParser {
  /**
   * Runs every known trailer/pattern check against a commit message (and optionally
   * the commit author name, needed for Aider's ` (aider)` author-suffix convention).
   * Returns all matches found (a commit can carry more than one trailer).
   */
  static parse(commitMessage: string, authorName: string = ''): TrailerMatch[] {
    const matches: TrailerMatch[] = [];
    const message = commitMessage || '';

    this.matchClaudeCode(message, matches);
    this.matchCopilot(message, matches);
    this.matchCursor(message, matches);
    this.matchCodex(message, matches);
    this.matchAider(message, authorName, matches);
    this.matchAssistedBy(message, matches);

    return matches;
  }

  /** Convenience: true if any trailer/pattern matched. */
  static hasMatch(commitMessage: string, authorName: string = ''): boolean {
    return this.parse(commitMessage, authorName).length > 0;
  }

  private static matchClaudeCode(message: string, matches: TrailerMatch[]): void {
    // Co-Authored-By: Claude <noreply@anthropic.com> (trailer key is case-insensitive)
    if (/^co-authored-by:\s*claude\s*<noreply@anthropic\.com>/im.test(message)) {
      matches.push({ tool: 'claude-code', pattern: 'trailer:claude-code' });
      return;
    }
    // "Generated with Claude Code" attribution line
    if (/generated with\s*\[?claude code\]?/i.test(message)) {
      matches.push({ tool: 'claude-code', pattern: 'trailer:claude-code-generated-with' });
    }
  }

  private static matchCopilot(message: string, matches: TrailerMatch[]): void {
    // Co-authored-by: Copilot <...@users.noreply.github.com> or <copilot@github.com>
    const coAuthored =
      /^co-authored-by:\s*copilot\s*<[^>]*(?:users\.noreply\.github\.com|copilot@github\.com)>/im;
    if (coAuthored.test(message)) {
      matches.push({ tool: 'copilot', pattern: 'trailer:copilot' });
    }
    // Agent-Logs-Url trailer indicates Copilot coding agent
    if (/^agent-logs-url:/im.test(message)) {
      matches.push({ tool: 'copilot', pattern: 'trailer:copilot-agent-logs-url' });
    }
  }

  private static matchCursor(message: string, matches: TrailerMatch[]): void {
    // Co-authored-by: Cursor <cursoragent@cursor.com>
    if (/^co-authored-by:\s*cursor\s*<cursoragent@cursor\.com>/im.test(message)) {
      matches.push({ tool: 'cursor', pattern: 'trailer:cursor' });
    }
  }

  private static matchCodex(message: string, matches: TrailerMatch[]): void {
    // Co-authored-by: Codex <noreply@openai.com> — medium confidence, unverified vendor string
    if (/^co-authored-by:\s*codex\s*<noreply@openai\.com>/im.test(message)) {
      matches.push({ tool: 'codex', pattern: 'unverified-pattern', unverified: true });
    }
  }

  private static matchAider(message: string, authorName: string, matches: TrailerMatch[]): void {
    // Author-name suffix: "Some Name (aider)"
    if (/\(aider\)\s*$/i.test(authorName.trim())) {
      matches.push({ tool: 'aider', pattern: 'trailer:aider-author-suffix' });
      return;
    }
    // Co-authored-by: aider (aider commits its own author line, but flag also supports a trailer)
    if (/^co-authored-by:\s*aider\b/im.test(message)) {
      matches.push({ tool: 'aider', pattern: 'trailer:aider-co-authored-by' });
      return;
    }
    // Message prefix convention: "aider: <message>"
    if (/^aider:\s*/i.test(message.trim())) {
      matches.push({ tool: 'aider', pattern: 'trailer:aider-message-prefix' });
    }
  }

  private static matchAssistedBy(message: string, matches: TrailerMatch[]): void {
    // Assisted-by: <agent>:<model>  (RFC trailer, Linux kernel/Fedora/Apache/LLVM/OpenTelemetry)
    const re = /^assisted-by:\s*([\w.\-]+):([\w.\-]+)/im;
    const m = re.exec(message);
    if (m) {
      const agentToken = m[1].toLowerCase();
      const model = m[2];
      matches.push({
        tool: this.agentTokenToTool(agentToken),
        model,
        pattern: 'trailer:assisted-by'
      });
    }
  }

  /** Maps the free-form agent token in an Assisted-by trailer to a known AITool. */
  private static agentTokenToTool(agentToken: string): AITool {
    if (/claude/.test(agentToken)) return 'claude-code';
    if (/copilot/.test(agentToken)) return 'copilot';
    if (/cursor/.test(agentToken)) return 'cursor';
    if (/codex/.test(agentToken)) return 'codex';
    if (/aider/.test(agentToken)) return 'aider';
    if (/gemini/.test(agentToken)) return 'gemini-cli';
    if (/ollama/.test(agentToken)) return 'ollama';
    return 'other';
  }
}
