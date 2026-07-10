import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { IgnoreFilter } from '../ignore';

export interface SurvivalOptions {
  cwd?: string;
  /** Concurrency pool size for `git blame` subprocesses. Defaults to os.cpus().length, capped at 8. */
  concurrency?: number;
  /** Skip files larger than this many bytes (default 1MB). */
  maxFileBytes?: number;
  /** Skip files with more than this many lines (default 20,000). */
  maxFileLines?: number;
  /** Overall wall-clock budget in milliseconds; once exceeded, remaining files are skipped. */
  timeBudgetMs?: number;
  ignoreFilter?: IgnoreFilter;
  onProgress?: (filesBlamed: number, totalFiles: number) => void;
}

export interface SurvivalResult {
  /** commitHash -> count of HEAD lines still attributed to that commit (git-blame reverse attribution). */
  survivingLines: Map<string, number>;
  /** Files that were skipped due to size guards or the time budget — commits touching only these are "survival: unknown". */
  skippedFiles: string[];
  filesBlamed: number;
  filesSkipped: number;
}

const DEFAULT_MAX_FILE_BYTES = 1024 * 1024; // 1MB
const DEFAULT_MAX_FILE_LINES = 20000;

/**
 * Pass 2 of the retroactive scan: blame HEAD once per file (not once per commit-per-file),
 * and reverse-attribute every surviving line back to the commit that introduced it.
 * O(files-alive-at-HEAD) git-blame invocations, amortized across every window commit that
 * touched those files — see docs/plans/04-architecture-audit-build-plan.md §2.3.
 */
export async function computeSurvival(
  touchedFiles: string[],
  options: SurvivalOptions = {}
): Promise<SurvivalResult> {
  const cwd = options.cwd || process.cwd();
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxFileLines = options.maxFileLines ?? DEFAULT_MAX_FILE_LINES;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? os.cpus().length, 8));
  const timeBudgetMs = options.timeBudgetMs ?? Infinity;
  const ignoreFilter = options.ignoreFilter;

  const startTime = Date.now();
  const survivingLines = new Map<string, number>();
  const skippedFiles: string[] = [];

  // De-dupe and filter to files that still exist at HEAD (working tree == HEAD is assumed
  // for a clean checkout; we read from disk since that's what's actually blame-able).
  const uniqueFiles = Array.from(new Set(touchedFiles));
  const candidateFiles: string[] = [];

  for (const file of uniqueFiles) {
    if (ignoreFilter && ignoreFilter.shouldIgnore(file)) continue;

    const absPath = path.join(cwd, file);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue; // file no longer exists at HEAD — nothing to blame
    }
    if (!stat.isFile()) continue;

    if (stat.size > maxFileBytes) {
      skippedFiles.push(file);
      continue;
    }

    candidateFiles.push(file);
  }

  let filesBlamed = 0;
  let cursor = 0;
  const totalFiles = candidateFiles.length;

  async function worker(): Promise<void> {
    while (cursor < candidateFiles.length) {
      if (Date.now() - startTime > timeBudgetMs) {
        // Budget exhausted — mark all remaining candidates as skipped (unknown survival).
        while (cursor < candidateFiles.length) {
          skippedFiles.push(candidateFiles[cursor]);
          cursor++;
        }
        return;
      }

      const idx = cursor++;
      const file = candidateFiles[idx];

      const lineCount = countLinesQuick(path.join(cwd, file), maxFileLines);
      if (lineCount === null) {
        skippedFiles.push(file);
      } else {
        const perCommit = await blameFile(file, cwd);
        if (perCommit === null) {
          skippedFiles.push(file);
        } else {
          for (const [hash, count] of perCommit.entries()) {
            survivingLines.set(hash, (survivingLines.get(hash) || 0) + count);
          }
        }
      }

      filesBlamed++;
      if (options.onProgress) {
        options.onProgress(filesBlamed, totalFiles);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, candidateFiles.length)) }, () => worker());
  await Promise.all(workers);

  return {
    survivingLines,
    skippedFiles,
    filesBlamed,
    filesSkipped: skippedFiles.length
  };
}

/**
 * Returns the file's line count, or null if it exceeds maxFileLines (size guard).
 * Cheap synchronous read — files are already size-bounded by maxFileBytes before this runs.
 */
function countLinesQuick(absPath: string, maxFileLines: number): number | null {
  try {
    const content = fs.readFileSync(absPath, 'utf8');
    // Guard against pathological single-line minified files too: count newlines, cap early.
    let lines = 1;
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10) {
        lines++;
        if (lines > maxFileLines) return null;
      }
    }
    return lines;
  } catch {
    return null; // unreadable (e.g. binary with invalid utf8, permissions) — skip
  }
}

/**
 * Runs `git blame --line-porcelain HEAD -- <file>` and returns a Map<commitHash, lineCount>
 * for that single file, parsing porcelain groups properly: a new attribution group starts
 * with a line matching `^<40-or-64-hex-hash> <origLine> <finalLine>(?: <numLines>)?$`, and
 * every subsequent line up to and including the tab-prefixed content line belongs to that
 * group's commit. This is NOT a naive "line startsWith(hash)" prefix match — commit hash
 * only appears once per group, with content lines following it via metadata, not repetition.
 */
function blameFile(file: string, cwd: string): Promise<Map<string, number> | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['blame', '--line-porcelain', 'HEAD', '--', file], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let buffer = '';
    let stderr = '';
    const counts = new Map<string, number>();
    let currentHash: string | null = null;

    const commitLineRe = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+)(?: (\d+))?$/;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => {
      buffer += data;
      let nlIdx: number;
      while ((nlIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.substring(0, nlIdx);
        buffer = buffer.substring(nlIdx + 1);
        processLine(line);
      }
    });

    function processLine(line: string): void {
      if (line.length === 0) return;

      if (line[0] === '\t') {
        // Content line — closes the current group. Attribute exactly one line to currentHash.
        if (currentHash) {
          counts.set(currentHash, (counts.get(currentHash) || 0) + 1);
        }
        return;
      }

      const commitMatch = commitLineRe.exec(line);
      if (commitMatch) {
        currentHash = commitMatch[1];
        return;
      }

      // Otherwise it's a metadata line (author, author-mail, summary, previous, filename, etc.)
      // belonging to the current group — no action needed, we only care about the content line.
    }

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (data: string) => {
      stderr += data;
    });

    child.on('error', () => resolve(null));

    child.on('close', (code) => {
      if (buffer.length > 0) {
        processLine(buffer);
      }
      if (code !== 0) {
        resolve(null); // e.g. file not tracked at HEAD, or blame failure — treat as unknown
        return;
      }
      resolve(counts);
    });
  });
}

/**
 * survivalRate(C) = survivingLines[C] / insertions(C), capped at 1.0.
 * Returns null (unknown) when the commit's insertions were 0 (nothing to measure) — callers
 * should distinguish this from a genuine 0 survival rate.
 */
export function survivalRateFor(survivingLines: number, insertions: number): number | null {
  if (insertions <= 0) return null;
  return Math.min(1.0, survivingLines / insertions);
}
