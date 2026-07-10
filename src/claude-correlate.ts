import * as fs from 'fs';
import * as path from 'path';
import { CLAUDE_LEDGER_FILENAME, LedgerEditEvent, LedgerEvent } from './claude-hooks';

/**
 * Correlates a landed git commit against the Claude Code hook ledger
 * (.devtrace/claude-ledger.jsonl) to upgrade detection to tier 2
 * ("instrumented", tool claude-code, confidence 0.85) — but only when no
 * tier-1 trailer already matched (trailers stay authoritative; see
 * src/detector.ts). Ledger events are watermarked by timestamp so a given
 * edit event is never counted toward more than one commit.
 *
 * See docs/plans/03b-sota-capture-research-completion.md Gap 1 / Gap 4
 * (tier scheme) and plan 04 §2.4 (T1.4).
 */

export const TIER2_CONFIDENCE = 0.85;

const WATERMARK_FILENAME = 'claude-ledger.watermark';

export interface Tier2CorrelationResult {
  matched: boolean;
  matchedFiles: string[];
  sessionIds: string[];
}

function getLedgerPath(cwd: string): string {
  return path.join(cwd, '.devtrace', CLAUDE_LEDGER_FILENAME);
}

function getWatermarkPath(cwd: string): string {
  return path.join(cwd, '.devtrace', WATERMARK_FILENAME);
}

function readWatermark(cwd: string): number {
  try {
    const raw = fs.readFileSync(getWatermarkPath(cwd), 'utf8').trim();
    const ts = Date.parse(raw);
    return Number.isNaN(ts) ? 0 : ts;
  } catch {
    return 0;
  }
}

function writeWatermark(cwd: string, isoTs: string): void {
  try {
    fs.writeFileSync(getWatermarkPath(cwd), isoTs, 'utf8');
  } catch {
    // Best-effort — a failed watermark write only risks double-counting a future
    // commit's correlation, not data loss or a crash.
  }
}

/** Reads and parses all ledger lines, tolerating malformed lines. */
function readLedgerEvents(cwd: string): LedgerEvent[] {
  const ledgerPath = getLedgerPath(cwd);
  if (!fs.existsSync(ledgerPath)) return [];

  let raw: string;
  try {
    raw = fs.readFileSync(ledgerPath, 'utf8');
  } catch {
    return [];
  }

  const events: LedgerEvent[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && (parsed.kind === 'edit' || parsed.kind === 'session-start')) {
        events.push(parsed as LedgerEvent);
      }
    } catch {
      // Skip malformed lines rather than aborting the whole file.
    }
  }
  return events;
}

/**
 * Determines whether the given commit's changed files were touched by
 * unconsumed Claude Code hook ledger events (i.e. events with ts newer than
 * the last-consumed watermark). Advances the watermark to the newest event
 * timestamp seen in this call, whether or not it matched a file, so events
 * are never double-counted across commits.
 *
 * `changedFiles` must be repo-relative paths (same convention the ledger
 * uses — see resolveRelativeFilePath in src/claude-hooks.ts).
 */
export function correlateCommitWithLedger(cwd: string, changedFiles: string[]): Tier2CorrelationResult {
  const events = readLedgerEvents(cwd);
  if (events.length === 0) {
    return { matched: false, matchedFiles: [], sessionIds: [] };
  }

  const watermark = readWatermark(cwd);
  const changedSet = new Set(changedFiles);

  let newestTs = watermark;
  const matchedFiles = new Set<string>();
  const sessionIds = new Set<string>();

  for (const event of events) {
    const ts = Date.parse(event.ts);
    if (Number.isNaN(ts) || ts <= watermark) continue;
    if (ts > newestTs) newestTs = ts;

    if (event.kind === 'edit') {
      const edit = event as LedgerEditEvent;
      if (changedSet.has(edit.filePath)) {
        matchedFiles.add(edit.filePath);
        sessionIds.add(edit.sessionId);
      }
    }
  }

  if (newestTs > watermark) {
    writeWatermark(cwd, new Date(newestTs).toISOString());
  }

  return {
    matched: matchedFiles.size > 0,
    matchedFiles: Array.from(matchedFiles),
    sessionIds: Array.from(sessionIds)
  };
}
