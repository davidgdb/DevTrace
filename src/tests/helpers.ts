import { execSync, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GitTracker } from '../git';

/**
 * Shared test fixture helpers.
 *
 * All fixture repos/dirs are created under a fresh mkdtemp() directory, never
 * under the real project cwd or the real home directory. Callers are
 * responsible for calling the returned cleanup function (or removing the dir
 * themselves) once done.
 */

/** Creates a fresh temp directory under the OS tmpdir, prefixed for easy identification. */
export function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `devtrace-test-${prefix}-`));
}

export function removeDir(dir: string): void {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Initializes a git repo at `dir` with a local (repo-scoped, not global)
 * git identity set, so tests never depend on (or pollute) global git config.
 * This matters especially in CI, which has no global user.name/user.email.
 */
export function initGitRepo(dir: string): void {
  execSync('git init', { cwd: dir, stdio: 'ignore' });
  execSync('git config user.name "Test Bot"', { cwd: dir, stdio: 'ignore' });
  execSync('git config user.email "bot@test.com"', { cwd: dir, stdio: 'ignore' });
}

/** Commits whatever is currently staged with a backdated author/committer date. */
export function commitBackdated(cwd: string, message: string, isoDate: string): string {
  execFileSync('git', ['commit', '-m', message], {
    cwd,
    env: { ...process.env, GIT_AUTHOR_DATE: isoDate, GIT_COMMITTER_DATE: isoDate }
  });
  return GitTracker.resolveRef('HEAD', cwd)!;
}

/** Writes a minimal, realistic Claude Code transcript JSONL fixture file. */
export function writeClaudeTranscript(filePath: string, opts: {
  sessionId: string;
  userPrompt: string;
  model?: string;
  timestampBase?: number;
  extraLines?: string[];
}): void {
  const ts0 = opts.timestampBase ?? Date.now();
  const lines: string[] = [];

  lines.push(JSON.stringify({
    type: 'user',
    message: { role: 'user', content: opts.userPrompt },
    sessionId: opts.sessionId,
    timestamp: new Date(ts0).toISOString(),
    cwd: '/irrelevant/for/fixture'
  }));

  if (opts.model) {
    lines.push(JSON.stringify({
      type: 'assistant',
      message: {
        role: 'assistant',
        model: opts.model,
        content: [{ type: 'text', text: 'A response.' }]
      },
      sessionId: opts.sessionId,
      timestamp: new Date(ts0 + 1000).toISOString()
    }));
  }

  if (opts.extraLines) {
    lines.push(...opts.extraLines);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lines.join('\n') + '\n');
}
