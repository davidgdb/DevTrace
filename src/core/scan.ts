import { spawn } from 'child_process';
import { AITool, ChangeType, DiffMetrics, FileDiff } from '../types';
import { TrailerParser } from '../capture/trailers';
import { MetricsClassifier } from '../metrics';
import { IgnoreFilter } from '../ignore';
import { ConfidenceTier } from '../detector';

/**
 * A single window commit as parsed from the streamed `git log` in Pass 1.
 * This is the in-memory unit the retro-scan operates on before it becomes a TraceSession.
 */
export interface ScannedCommit {
  commitHash: string;
  parentHash: string; // empty string for a root commit
  authorName: string;
  authorDate: string; // ISO 8601
  message: string; // full raw body (subject + trailers)
  diff: DiffMetrics;
  aiTool: AITool;
  aiToolConfidence: number;
  aiToolTier: ConfidenceTier;
  reasons: string[];
  changeType: ChangeType;
  changeTypeConfidence: number;
}

export interface ScanResult {
  commits: ScannedCommit[]; // oldest-first
  totalCommitsSeen: number; // before ignore-filtering removed empty diffs
}

export interface ScanOptions {
  since?: string; // e.g. "90 days ago" or a git-parsable date expression
  cwd?: string;
  ignoreFilter?: IgnoreFilter;
  onProgress?: (commitsParsed: number) => void;
}

// Field/record delimiters chosen to never collide with real commit content.
// Commit messages can contain anything except NUL, but they realistically never
// contain the ASCII "record separator" (0x1e) or "unit separator" (0x1f) control
// characters, so we use those instead of trying to escape arbitrary message bytes.
const RECORD_SEP = '\x1e';
const FIELD_SEP = '\x1f';
const GIT_LOG_FORMAT = `${RECORD_SEP}%H${FIELD_SEP}%an${FIELD_SEP}%aI${FIELD_SEP}%P${FIELD_SEP}%B${RECORD_SEP}`;

// Same heuristic weights/caps as AIDetector's tier-3 logic (src/detector.ts). Duplicated here
// (rather than calling AIDetector.detect) because that method spawns `git show`/`git rev-parse`
// per commit for metadata + parent lookup — exactly the per-commit-spawn cost Pass 1 must avoid.
// We already have author/timestamp/parent from the single streamed log, so we replicate the
// pure scoring logic in-memory instead.
const HEURISTIC_SIGNAL_CAP = 0.25;
const HEURISTIC_TIER_CAP = 0.5;
const TRAILER_CONFIDENCE = 0.95;
const UNKNOWN_MAX_CONFIDENCE = 0.3;
const VELOCITY_THRESHOLD_SECONDS = 45;
const VELOCITY_MIN_LINES = 20;
const GREENFIELD_MIN_INSERTIONS = 150;

/**
 * In-memory equivalent of AIDetector.detect's tier-3 heuristics, taking the parent commit's
 * timestamp directly instead of spawning git to look it up. Tier-1 trailer matching is
 * identical to AIDetector (delegates to the same TrailerParser).
 */
function classifyCommit(
  commitHash: string,
  authorName: string,
  message: string,
  diff: DiffMetrics,
  authorDate: string,
  parentDate: string | null
): { tool: AITool; confidence: number; tier: ConfidenceTier; reasons: string[] } {
  const reasons: string[] = [];

  // --- Tier 1: confirmed trailer match(es) ---
  const trailerMatches = TrailerParser.parse(message, authorName);
  if (trailerMatches.length > 0) {
    const primary = trailerMatches[0];
    for (const match of trailerMatches) {
      const suffix = match.model ? ` (model: ${match.model})` : '';
      reasons.push(`${match.pattern}${match.unverified ? ' [unverified-pattern]' : ''}${suffix}`);
    }
    return { tool: primary.tool, confidence: TRAILER_CONFIDENCE, tier: 1, reasons };
  }

  // --- Tier 3: heuristic weak priors ---
  let heuristicScore = 0;
  let heuristicFired = false;

  if (parentDate) {
    const commitTime = new Date(authorDate).getTime();
    const parentTime = new Date(parentDate).getTime();
    const diffSeconds = (commitTime - parentTime) / 1000;

    if (diffSeconds > 0 && diffSeconds < VELOCITY_THRESHOLD_SECONDS) {
      const linesChanged = diff.totalInsertions + diff.totalDeletions;
      if (linesChanged > VELOCITY_MIN_LINES) {
        heuristicFired = true;
        heuristicScore += Math.min(HEURISTIC_SIGNAL_CAP, 0.2);
        reasons.push(`heuristic:velocity (${diffSeconds.toFixed(1)}s < ${VELOCITY_THRESHOLD_SECONDS}s threshold, ${linesChanged} lines changed)`);
      }
    }
  }

  if (diff.totalInsertions > GREENFIELD_MIN_INSERTIONS && diff.totalDeletions === 0) {
    heuristicFired = true;
    heuristicScore += Math.min(HEURISTIC_SIGNAL_CAP, 0.2);
    reasons.push(`heuristic:greenfield (${diff.totalInsertions} insertions, 0 deletions)`);
  }

  if (heuristicFired) {
    return { tool: 'unknown-ai', confidence: Math.min(HEURISTIC_TIER_CAP, heuristicScore), tier: 3, reasons };
  }

  reasons.push('tier0:no-signal');
  return { tool: 'none', confidence: UNKNOWN_MAX_CONFIDENCE, tier: 0, reasons };
}

/**
 * Parses a single numstat block (lines following a commit header, up to the next RECORD_SEP)
 * into a DiffMetrics. Handles binary files ("-\t-\tpath") and rename lines
 * ("old.ts => new.ts" or the "{old => new}/rest.ts" braced form).
 */
function parseNumstatBlock(lines: string[], ignoreFilter?: IgnoreFilter): DiffMetrics {
  const files: FileDiff[] = [];
  let totalInsertions = 0;
  let totalDeletions = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const tabParts = line.split('\t');
    if (tabParts.length < 3) continue;

    const insRaw = tabParts[0];
    const delRaw = tabParts[1];
    const pathField = tabParts.slice(2).join('\t');

    const filepath = resolveRenamedPath(pathField);
    if (ignoreFilter && ignoreFilter.shouldIgnore(filepath)) {
      continue;
    }

    const isBinary = insRaw === '-' || delRaw === '-';
    const insertions = isBinary ? 0 : parseInt(insRaw, 10) || 0;
    const deletions = isBinary ? 0 : parseInt(delRaw, 10) || 0;

    const dotIdx = filepath.lastIndexOf('.');
    const slashIdx = filepath.lastIndexOf('/');
    const ext = dotIdx > slashIdx ? filepath.substring(dotIdx + 1).toLowerCase() : '';

    files.push({
      path: filepath,
      insertions,
      deletions,
      isBinary,
      language: ext || null
    });

    totalInsertions += insertions;
    totalDeletions += deletions;
  }

  return {
    filesChanged: files.length,
    totalInsertions,
    totalDeletions,
    netLines: totalInsertions - totalDeletions,
    files
  };
}

/**
 * Resolves numstat's rename path notations to the post-rename (current) path:
 *   "old.ts => new.ts"                  -> "new.ts"
 *   "src/{old => new}/file.ts"          -> "src/new/file.ts"
 *   "plain/unchanged/path.ts"           -> unchanged
 */
function resolveRenamedPath(pathField: string): string {
  const braceMatch = pathField.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (braceMatch) {
    const [, prefix, , after, suffix] = braceMatch;
    return `${prefix}${after}${suffix}`;
  }
  const simpleArrow = pathField.split(' => ');
  if (simpleArrow.length === 2) {
    return simpleArrow[1].trim();
  }
  return pathField;
}

/**
 * Pass 1 of the retroactive scan: a single streamed `git log` subprocess covering the
 * requested window, parsed incrementally into classified ScannedCommit records.
 * No per-commit git spawns — velocity heuristic uses consecutive commit timestamps
 * already present in the stream (parent lookup by hash, not by re-invoking git).
 */
export function scanCommitHistory(options: ScanOptions = {}): Promise<ScanResult> {
  const cwd = options.cwd || process.cwd();
  const since = options.since || '90 days ago';
  const ignoreFilter = options.ignoreFilter;

  return new Promise((resolve, reject) => {
    const args = [
      'log',
      `--since=${since}`,
      '--no-merges',
      '--numstat',
      '--date=iso-strict',
      `--format=${GIT_LOG_FORMAT}`,
      'HEAD'
    ];

    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

    let buffer = '';
    let stderr = '';
    const rawCommits: {
      hash: string;
      authorName: string;
      authorDate: string;
      parentHashes: string[];
      message: string;
      numstatLines: string[];
    }[] = [];

    // Each commit record is bracketed by RECORD_SEP on both sides:
    //   RS H \x1f an \x1f aI \x1f P \x1f B RS \n\n <numstat lines...>
    // and the numstat lines run until the *next* record's opening RECORD_SEP. So splitting
    // the whole stream on RECORD_SEP yields, in order: [leading-junk, header1, numstat1,
    // header2, numstat2, ...] — odd-indexed segments (1-based pairs starting at index 1)
    // are headers, the segment immediately after each header is that same commit's numstat.
    let pendingHeader: { hash: string; authorName: string; authorDate: string; parentHashes: string[]; message: string } | null = null;

    function consumeBuffer(finalFlush: boolean): void {
      let idx: number;
      // Keep the last (possibly incomplete) segment in `buffer` unless this is the final flush.
      while ((idx = buffer.indexOf(RECORD_SEP)) !== -1) {
        const segment = buffer.substring(0, idx);
        buffer = buffer.substring(idx + 1);
        consumeSegment(segment);
      }
      if (finalFlush && buffer.length > 0) {
        consumeSegment(buffer);
        buffer = '';
      }
    }

    function consumeSegment(segment: string): void {
      if (pendingHeader === null) {
        // This segment is a header (or leading junk before the first header).
        const fields = segment.split(FIELD_SEP);
        if (fields.length < 5) {
          return; // leading junk / malformed — not a header, stay in header-seeking state
        }
        const [hash, authorName, authorDate, parents, ...messageParts] = fields;
        pendingHeader = {
          hash: hash.trim(),
          authorName: authorName.trim(),
          authorDate: authorDate.trim(),
          parentHashes: parents.trim().length > 0 ? parents.trim().split(/\s+/) : [],
          message: messageParts.join(FIELD_SEP)
        };
      } else {
        // This segment is the numstat block belonging to pendingHeader.
        const numstatLines = segment
          .split('\n')
          .map(l => l.trim())
          .filter(l => l.length > 0);
        rawCommits.push({ ...pendingHeader, numstatLines });
        pendingHeader = null;
      }
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => {
      buffer += data;
      consumeBuffer(false);
      if (options.onProgress) {
        options.onProgress(rawCommits.length);
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (data: string) => {
      stderr += data;
    });

    child.on('error', (err) => reject(err));

    child.on('close', (code) => {
      consumeBuffer(true);
      if (code !== 0 && rawCommits.length === 0) {
        // Empty repo / no commits in window is not an error; only reject on genuine failures
        // where git produced neither output nor commits.
        if (stderr.trim().length > 0) {
          reject(new Error(`git log failed (exit ${code}): ${stderr.trim()}`));
          return;
        }
      }

      // git log emits newest-first; reverse to oldest-first so parent-date lookups
      // (needed for the velocity heuristic) can use a simple hash map built as we go,
      // and so downstream consumers see a natural chronological order.
      const chronological = rawCommits.slice().reverse();
      const dateByHash = new Map<string, string>();
      for (const rc of chronological) {
        dateByHash.set(rc.hash, rc.authorDate);
      }

      const commits: ScannedCommit[] = [];
      for (const rc of chronological) {
        const diff = parseNumstatBlock(rc.numstatLines, ignoreFilter);
        // Skip commits that touched nothing but ignored paths (mirrors post-commit hook behavior).
        if (rc.numstatLines.length > 0 && diff.filesChanged === 0) {
          continue;
        }

        const parentHash = rc.parentHashes[0] || '';
        const parentDate = parentHash ? dateByHash.get(parentHash) || null : null;

        const classification = classifyCommit(rc.hash, rc.authorName, rc.message, diff, rc.authorDate, parentDate);
        const changeType = MetricsClassifier.classify(diff, rc.message);

        commits.push({
          commitHash: rc.hash,
          parentHash,
          authorName: rc.authorName,
          authorDate: rc.authorDate,
          message: rc.message,
          diff,
          aiTool: classification.tool,
          aiToolConfidence: classification.confidence,
          aiToolTier: classification.tier,
          reasons: classification.reasons,
          changeType: changeType.changeType,
          changeTypeConfidence: changeType.confidence
        });
      }

      resolve({ commits, totalCommitsSeen: rawCommits.length });
    });
  });
}
