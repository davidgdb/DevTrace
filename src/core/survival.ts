import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { IgnoreFilter } from '../ignore';
import { Survival30d } from '../types';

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
        const perCommit = await blameFile(file, 'HEAD', cwd);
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
 * Runs `git blame --line-porcelain <ref> -- <file>` and returns a Map<commitHash, lineCount>
 * for that single file, parsing porcelain groups properly: a new attribution group starts
 * with a line matching `^<40-or-64-hex-hash> <origLine> <finalLine>(?: <numLines>)?$`, and
 * every subsequent line up to and including the tab-prefixed content line belongs to that
 * group's commit. This is NOT a naive "line startsWith(hash)" prefix match — commit hash
 * only appears once per group, with content lines following it via metadata, not repetition.
 *
 * `ref` may be any git-ish (HEAD or a specific boundary commit hash) so this can be reused
 * for both HEAD survival and windowed (commit+30d) survival against the same file.
 */
function blameFile(file: string, ref: string, cwd: string): Promise<Map<string, number> | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['blame', '--line-porcelain', ref, '--', file], {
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

const WINDOW_DAYS = 30;
const WINDOW_MS = WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** Minimal shape windowed survival needs from a scanned/traced commit. */
export interface WindowedCommitInput {
  commitHash: string;
  authorDate: string; // ISO 8601
  insertions: number;
  files: string[]; // non-binary touched paths, already ignore-filtered
}

export interface WindowedSurvivalOptions {
  cwd?: string;
  concurrency?: number;
  maxFileBytes?: number;
  maxFileLines?: number;
  timeBudgetMs?: number;
  /** Reference "now" for the 30-day window-open check. Defaults to Date.now(); tests can pin it. */
  now?: number;
  onProgress?: (blamed: number, total: number) => void;
}

export interface WindowedSurvivalResult {
  /** commitHash -> resolved Survival30d verdict. Every eligible input commit gets an entry. */
  survival30d: Map<string, Survival30d>;
}

/**
 * Windowed 30-day survival (T1.1): for each commit old enough to have a full 30-day window,
 * blame the (file, boundary-commit) pair at the last commit within [C.date, C.date+30d] —
 * NOT always HEAD — and reverse-attribute surviving lines the same way computeSurvival does.
 * Commits younger than 30 days are 'window-open' (never a fabricated false/0). Commits that hit
 * a size guard or the time budget are 'unknown', never silently coerced to 0.
 *
 * Perf: (file, boundary) blame pairs are cached and computed at most once even when many
 * commits resolve to the same boundary commit (common for repos with sparse commit cadence),
 * reusing the same bounded concurrency pool and time budget as computeSurvival.
 */
export async function computeWindowedSurvival(
  commits: WindowedCommitInput[],
  options: WindowedSurvivalOptions = {}
): Promise<WindowedSurvivalResult> {
  const cwd = options.cwd || process.cwd();
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxFileLines = options.maxFileLines ?? DEFAULT_MAX_FILE_LINES;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? os.cpus().length, 8));
  const timeBudgetMs = options.timeBudgetMs ?? Infinity;
  const now = options.now ?? Date.now();

  const startTime = Date.now();
  const survival30d = new Map<string, Survival30d>();

  // Step 1: classify each commit as window-open (too young) or eligible, and resolve the
  // boundary commit (last commit at or before C.date + 30d) for eligible ones. Boundary
  // resolution is one cheap `git rev-list` per commit (not per file) — negligible next to blame.
  const boundaryByCommit = new Map<string, string | null>(); // commitHash -> boundary hash | null (resolution failed -> unknown)
  const eligible: WindowedCommitInput[] = [];

  for (const c of commits) {
    const commitTime = new Date(c.authorDate).getTime();
    if (isNaN(commitTime) || now - commitTime < WINDOW_MS) {
      survival30d.set(c.commitHash, { status: 'window-open' });
      continue;
    }
    eligible.push(c);
    const boundaryDate = new Date(commitTime + WINDOW_MS).toISOString();
    const boundary = resolveBoundaryCommit(boundaryDate, cwd);
    boundaryByCommit.set(c.commitHash, boundary);
    if (boundary === null) {
      survival30d.set(c.commitHash, { status: 'unknown' });
    }
  }

  const measurable = eligible.filter(c => boundaryByCommit.get(c.commitHash) !== null);
  if (measurable.length === 0) {
    return { survival30d };
  }

  // Step 2: group (file, boundary) pairs so a pair shared by multiple commits (same boundary
  // touching the same file) is blamed exactly once.
  type PairKey = string; // `${boundary} ${file}`
  const pairSurviving = new Map<PairKey, Map<string, number> | 'unknown'>();
  const pairsToBlame: { key: PairKey; boundary: string; file: string }[] = [];
  const seenPairs = new Set<PairKey>();

  for (const c of measurable) {
    const boundary = boundaryByCommit.get(c.commitHash)!;
    for (const file of c.files) {
      const key = `${boundary} ${file}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      pairsToBlame.push({ key, boundary, file });
    }
  }

  let blamed = 0;
  let cursor = 0;
  const total = pairsToBlame.length;

  async function worker(): Promise<void> {
    while (cursor < pairsToBlame.length) {
      if (Date.now() - startTime > timeBudgetMs) {
        while (cursor < pairsToBlame.length) {
          const { key } = pairsToBlame[cursor];
          pairSurviving.set(key, 'unknown');
          cursor++;
        }
        return;
      }

      const idx = cursor++;
      const { key, boundary, file } = pairsToBlame[idx];

      const lineCount = countLinesAtRefQuick(file, boundary, cwd, maxFileBytes, maxFileLines);
      if (lineCount === null) {
        pairSurviving.set(key, 'unknown');
      } else {
        const perCommit = await blameFile(file, boundary, cwd);
        pairSurviving.set(key, perCommit === null ? 'unknown' : perCommit);
      }

      blamed++;
      if (options.onProgress) {
        options.onProgress(blamed, total);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, pairsToBlame.length)) }, () => worker());
  await Promise.all(workers);

  // Step 3: aggregate per commit from its (boundary, file) pairs' cached blame results.
  for (const c of measurable) {
    const boundary = boundaryByCommit.get(c.commitHash)!;
    let surviving = 0;
    let anyUnknown = false;

    for (const file of c.files) {
      const key = `${boundary} ${file}`;
      const result = pairSurviving.get(key);
      if (result === undefined || result === 'unknown') {
        anyUnknown = true;
        continue;
      }
      surviving += result.get(c.commitHash) || 0;
    }

    if (anyUnknown) {
      // If the time budget was hit, degrade to unknown rather than silently understating
      // survival from only the files that did get blamed.
      survival30d.set(c.commitHash, { status: 'unknown' });
      continue;
    }

    const rate = survivalRateFor(surviving, c.insertions);
    survival30d.set(c.commitHash, rate === null ? { status: 'unknown' } : { status: 'measured', rate });
  }

  return { survival30d };
}

/**
 * Resolves the boundary commit for a windowed measurement: the last commit at or before
 * `beforeDateIso` (i.e. "closest to C+30d without going over"), reachable from HEAD.
 * Returns null if resolution fails (e.g. shallow clone missing history) — callers must
 * treat that as 'unknown', never fabricate a survival number.
 */
function resolveBoundaryCommit(beforeDateIso: string, cwd: string): string | null {
  try {
    const result = spawnSync(
      'git',
      ['rev-list', '-1', `--before=${beforeDateIso}`, 'HEAD'],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    if (result.status !== 0) return null;
    const hash = result.stdout.trim();
    return hash.length > 0 ? hash : null;
  } catch {
    return null;
  }
}

/**
 * Size-guard check for a file *as it existed at `ref`* (not the working tree — the boundary
 * commit is generally not HEAD, so we must read git object size/content, not disk state).
 * Returns the line count, or null if the file doesn't exist at ref, exceeds the byte/line
 * guard, or is otherwise unreadable (binary, etc.).
 */
function countLinesAtRefQuick(
  file: string,
  ref: string,
  cwd: string,
  maxFileBytes: number,
  maxFileLines: number
): number | null {
  try {
    const sizeResult = spawnSync('git', ['cat-file', '-s', `${ref}:${file}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (sizeResult.status !== 0) return null; // file doesn't exist at this ref
    const size = parseInt(sizeResult.stdout.trim(), 10);
    if (isNaN(size) || size > maxFileBytes) return null;

    const contentResult = spawnSync('git', ['show', `${ref}:${file}`], {
      cwd,
      encoding: 'utf8',
      maxBuffer: maxFileBytes + 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (contentResult.status !== 0) return null;
    const content = contentResult.stdout;

    let lines = 1;
    for (let i = 0; i < content.length; i++) {
      if (content.charCodeAt(i) === 10) {
        lines++;
        if (lines > maxFileLines) return null;
      }
    }
    return lines;
  } catch {
    return null;
  }
}
