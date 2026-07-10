/** Unique session identifier using crypto.randomUUID() */
export type SessionId = string;

/** Git tree hash for exact workspace snapshots */
export type TreeHash = string;

/** Semantic classification of a code change */
export type ChangeType =
  | 'feature'
  | 'bugfix'
  | 'refactor'
  | 'test'
  | 'docs'
  | 'config'
  | 'style'
  | 'unknown';

/** AI tool identifier */
export type AITool =
  | 'claude-code'
  | 'gemini-cli'
  | 'cursor'
  | 'copilot'
  | 'codex'
  | 'aider'
  | 'ollama'
  | 'other'
  | 'unknown-ai' // heuristic-only signal fired but tool identity is a guess (tier 3)
  | 'none'; // human-only commit

/** Capture origin */
export type CaptureMode = 'auto-hook' | 'manual' | 'retro-scan';

/** Fine-grained diff metrics per file */
export interface FileDiff {
  path: string;
  insertions: number;
  deletions: number;
  isBinary: boolean;
  language: string | null;
}

/** Aggregate diff statistics */
export interface DiffMetrics {
  filesChanged: number;
  totalInsertions: number;
  totalDeletions: number;
  netLines: number;           // insertions - deletions
  files: FileDiff[];          // per-file breakdown
}

/** Test execution results */
export interface TestResult {
  command: string;            // e.g., "npm test"
  exitCode: number;
  passed: number;
  failed: number;
  skipped: number;
  duration: number;           // milliseconds
  raw: string;                // truncated stdout
}

/** Configuration schema for DevTrace-AI */
export interface DevTraceConfig {
  storageDir: string;         // e.g. ".devtrace"
  testCommand: string | null; // e.g. "npm test" or null (auto-detect)
  chatLogPath: string | null; // path to manual chat logs if provided
  autoGitIgnore: boolean;     // automatically add storageDir to .gitignore
  runTestsAsync: boolean;     // run tests in background (non-blocking)
}

/** A single captured development session */
export interface TraceSession {
  // Identity
  id: SessionId;
  version: number;            // schema version for forward compat

  // Timing
  timestamp: string;          // ISO 8601
  commitHash: string;
  parentCommitHash: string;

  // Capture metadata
  captureMode: CaptureMode;
  aiTool: AITool;
  aiToolConfidence: number;   // 0-1, how confident the detection is
  aiToolTier?: 0 | 1 | 2 | 3; // confidence tier: 1=confirmed, 2=corroborated (reserved), 3=heuristic, 0=unknown. Optional for backward compat with older session records.

  // Git state
  treeHashBefore: TreeHash;
  treeHashAfter: TreeHash;
  branchName: string;
  diff: DiffMetrics;

  // Semantic classification
  changeType: ChangeType;
  changeTypeConfidence: number;

  // Quality signals (auto-captured)
  testResult: TestResult | null;

  // Manual annotations (optional, added via `devtrace annotate`)
  annotation?: {
    promptText?: string;
    // Multi-dimensional Likert scales (1-5) instead of coarse categories
    // 1 = completely wrong/fail, 5 = perfect
    correctness?: 1 | 2 | 3 | 4 | 5;
    completeness?: 1 | 2 | 3 | 4 | 5;
    effortToIntegrate?: 1 | 2 | 3 | 4 | 5;
    notes?: string;
    iterationCount?: number;
    chatLogFile?: string; // Path or link to chat log uploaded by developer
    taskComplexity?: 'low' | 'medium' | 'high';
    llmModelName?: string;
  };

  // Longitudinal churn tracking (populated asynchronously by `devtrace churn`)
  churn?: {
    modifiedWithin1Day: boolean;
    modifiedWithin7Days: boolean;
    modifiedWithin30Days: boolean;
    linesReverted: number;    // how many of the original insertions were deleted
    survivalRate: number;     // 0-1, % of inserted lines still present
  };
}

/** Aggregate statistics for reporting */
export interface AggregateStats {
  totalSessions: number;
  byTool: Record<AITool, {
    count: number;
    avgInsertions: number;
    avgDeletions: number;
    avgNetLines: number;
    testPassRate: number;
  }>;
  byChangeType: Record<ChangeType, {
    count: number;
    avgSize: number;
    aiRate: number;           // % that were AI-assisted
  }>;
  timeline: {
    date: string;
    totalCommits: number;
    aiCommits: number;
    avgDiffSize: number;
  }[];
}
