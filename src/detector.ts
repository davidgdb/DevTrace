import { AITool, DiffMetrics } from './types';
import { GitTracker } from './git';
import { TrailerParser } from './capture/trailers';

/**
 * Confidence tier per docs/plans/03b-sota-capture-research-completion.md Gap 4:
 *   1 = Confirmed      (trailer / Assisted-by / vendor-attested)
 *   2 = Corroborated   (reserved — future hook/OTel-instrumented capture, not implemented yet)
 *   3 = Heuristic       (git-only signals: velocity, greenfield diff shape — weak priors only)
 *   0 = Unknown         (no evidence either way)
 */
export type ConfidenceTier = 0 | 1 | 2 | 3;

export interface DetectionResult {
  tool: AITool;
  confidence: number; // 0.0 to 1.0
  tier: ConfidenceTier;
  reasons: string[];
}

// Heuristic (tier 3) signals are weak priors, never proof. Each contributes at most
// this much confidence individually, and the tier as a whole is capped well below
// the trailer-confirmed floor so it can never be mistaken for a confirmed detection.
const HEURISTIC_SIGNAL_CAP = 0.25;
const HEURISTIC_TIER_CAP = 0.5;
const TRAILER_CONFIDENCE = 0.95;
const UNKNOWN_MAX_CONFIDENCE = 0.3;

export class AIDetector {
  /**
   * Evaluates whether a commit shows AI provenance, tier-first:
   *   Tier 1 (confirmed): any commit-trailer match from TrailerParser — fact, not inference.
   *   Tier 3 (heuristic): velocity/greenfield diff-shape priors, demoted and capped.
   *   Tier 0 (unknown): no evidence — reported with LOW confidence (this used to be
   *     inverted into a fabricated 1.0 "confidence it's human"; see reasons below for the fix).
   */
  static detect(commitHash: string, diff: DiffMetrics, cwd: string = process.cwd()): DetectionResult {
    const reasons: string[] = [];
    const metadata = GitTracker.getCommitMetadata(commitHash, cwd);
    const commitMsg = metadata.message;

    // --- Tier 1: confirmed trailer match(es) ---
    const trailerMatches = TrailerParser.parse(commitMsg, metadata.author);
    if (trailerMatches.length > 0) {
      const primary = trailerMatches[0];
      for (const match of trailerMatches) {
        const suffix = match.model ? ` (model: ${match.model})` : '';
        reasons.push(`${match.pattern}${match.unverified ? ' [unverified-pattern]' : ''}${suffix}`);
      }
      return {
        tool: primary.tool,
        confidence: TRAILER_CONFIDENCE,
        tier: 1,
        reasons
      };
    }

    // --- Tier 3: heuristic weak priors (git-only signals; never proof) ---
    let heuristicScore = 0;
    let heuristicFired = false;

    // Velocity heuristic: commit landed <45s after its parent with >20 lines changed.
    // Weak in both directions — false positives on --amend/squash/typo commits, false
    // negatives on careful AI sessions, and rebases rewrite the timestamps it depends on.
    try {
      const parentHash = GitTracker.resolveRef(`${commitHash}~1`, cwd);
      if (parentHash) {
        const parentMetadata = GitTracker.getCommitMetadata(parentHash, cwd);
        const commitTime = new Date(metadata.timestamp).getTime();
        const parentTime = new Date(parentMetadata.timestamp).getTime();
        const diffSeconds = (commitTime - parentTime) / 1000;

        if (diffSeconds > 0 && diffSeconds < 45) {
          const linesChanged = diff.totalInsertions + diff.totalDeletions;
          if (linesChanged > 20) {
            heuristicFired = true;
            heuristicScore += Math.min(HEURISTIC_SIGNAL_CAP, 0.2);
            reasons.push(`heuristic:velocity (${diffSeconds.toFixed(1)}s < 45s threshold, ${linesChanged} lines changed)`);
          }
        }
      }
    } catch {
      // No parent (initial commit) — velocity heuristic doesn't apply.
    }

    // Greenfield density heuristic: large insert-only diffs are typical of AI initial dumps,
    // but equally typical of vendored code drops, generated files, or human scaffolding.
    if (diff.totalInsertions > 150 && diff.totalDeletions === 0) {
      heuristicFired = true;
      heuristicScore += Math.min(HEURISTIC_SIGNAL_CAP, 0.2);
      reasons.push(`heuristic:greenfield (${diff.totalInsertions} insertions, 0 deletions)`);
    }

    if (heuristicFired) {
      const confidence = Math.min(HEURISTIC_TIER_CAP, heuristicScore);
      return {
        tool: 'unknown-ai',
        confidence,
        tier: 3,
        reasons
      };
    }

    // --- Tier 0: no evidence. Honest low confidence — NOT a fabricated 1.0 "human" score. ---
    reasons.push('tier0:no-signal');
    return {
      tool: 'none',
      confidence: UNKNOWN_MAX_CONFIDENCE,
      tier: 0,
      reasons
    };
  }
}
