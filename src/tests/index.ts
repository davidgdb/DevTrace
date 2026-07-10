import { execSync, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitTracker } from '../git';
import { IgnoreFilter } from '../ignore';
import { AIDetector } from '../detector';
import { TrailerParser } from '../capture/trailers';
import { StorageManager } from '../storage';
import { MetricsAnalyzer } from '../analyzer';
import { ReportGenerator } from '../reporter';
import { MetricsClassifier } from '../metrics';
import { GlobalConfigManager } from '../config';
import { ClaudeCaptureSource, slugifyCwd } from '../capture/claude';

const TEST_REPO_DIR = path.join(process.cwd(), 'temp_test_git_repo');
const CLAUDE_FIXTURE_DIR = path.join(process.cwd(), 'temp_test_claude_projects');

function setupTestRepo(): void {
  if (fs.existsSync(TEST_REPO_DIR)) {
    fs.rmSync(TEST_REPO_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(TEST_REPO_DIR, { recursive: true });

  // Init Git repo
  execSync('git init', { cwd: TEST_REPO_DIR });
  execSync('git config user.name "Test Bot"', { cwd: TEST_REPO_DIR });
  execSync('git config user.email "bot@test.com"', { cwd: TEST_REPO_DIR });
}

function cleanTestRepo(): void {
  if (fs.existsSync(TEST_REPO_DIR)) {
    fs.rmSync(TEST_REPO_DIR, { recursive: true, force: true });
  }
}

function cleanClaudeFixtures(): void {
  if (fs.existsSync(CLAUDE_FIXTURE_DIR)) {
    fs.rmSync(CLAUDE_FIXTURE_DIR, { recursive: true, force: true });
  }
}

/** Writes a minimal, realistic Claude Code transcript JSONL fixture file. */
function writeClaudeTranscript(filePath: string, opts: {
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

async function runTests() {
  console.log('🧪 Starting DevTrace-AI Self-Contained Integration Test Suite...\n');

  try {
    // 1. Setup Mock Repo
    setupTestRepo();
    console.log('✅ Created temporary testing git repository.');

    // 2. Test Ignore Filter
    console.log('🏃 Testing IgnoreFilter...');
    fs.writeFileSync(path.join(TEST_REPO_DIR, '.devtraceignore'), 'secret.key\n*.log\nnode_modules/\n');
    const ignoreFilter = new IgnoreFilter(TEST_REPO_DIR);

    assert(ignoreFilter.shouldIgnore('package-lock.json') === true, 'Default lockfile should be ignored');
    assert(ignoreFilter.shouldIgnore('src/index.ts') === false, 'Source file should not be ignored');
    assert(ignoreFilter.shouldIgnore('secret.key') === true, 'Exclusion in .devtraceignore should be ignored');
    assert(ignoreFilter.shouldIgnore('app.log') === true, 'Wildcard file should be ignored');
    console.log('✅ IgnoreFilter verified.');

    // 3. Test Git Operations & Diff Tracker
    console.log('🏃 Testing GitTracker & Commit Operations...');
    // Create initial commit
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'README.md'), '# Mock Project\n');
    execSync('git add . && git commit -m "Initial commit"', { cwd: TEST_REPO_DIR });
    const commit1 = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;
    
    // Create secondary commit
    const mockCode = Array(25).fill('console.log("hello");').join('\n') + '\n';
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'index.ts'), mockCode);
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'secret.key'), '123456');
    execSync('git add .', { cwd: TEST_REPO_DIR });
    execFileSync('git', [
      'commit', '-m',
      'Add index file and cursor AI key\n\nCo-authored-by: Cursor <cursoragent@cursor.com>'
    ], { cwd: TEST_REPO_DIR });
    const commit2 = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;

    const diff = GitTracker.getDiff(commit1, commit2, TEST_REPO_DIR);
    assert(diff.filesChanged === 2, `Expected 2 files changed, found ${diff.filesChanged}`);
    
    // Apply ignore filters to diff
    const filteredFiles = diff.files.filter(f => !ignoreFilter.shouldIgnore(f.path));
    assert(filteredFiles.length === 1, `Expected 1 filtered file change, found ${filteredFiles.length}`);
    assert(filteredFiles[0].path === 'index.ts', 'Expected only index.ts to remain');
    console.log('✅ GitTracker diffing and filtering verified.');

    // 4. Test Merge Commit Detection
    console.log('🏃 Testing Git Merge Commit Detection...');
    execSync('git checkout -b branch1', { cwd: TEST_REPO_DIR });
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'file1.txt'), 'content1');
    execSync('git add . && git commit -m "Commit branch1"', { cwd: TEST_REPO_DIR });

    execSync('git checkout master || git checkout main', { cwd: TEST_REPO_DIR });
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'file2.txt'), 'content2');
    execSync('git add . && git commit -m "Commit master"', { cwd: TEST_REPO_DIR });
    const commitMaster = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;

    execSync('git merge branch1 --no-edit', { cwd: TEST_REPO_DIR });
    const commitMerge = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;

    assert(GitTracker.isMergeCommit(commitMerge, TEST_REPO_DIR) === true, 'Expected merge commit to be detected');
    assert(GitTracker.isMergeCommit(commitMaster, TEST_REPO_DIR) === false, 'Expected regular commit not to be merge');
    console.log('✅ Git Merge Commit Detection verified.');

    // 5. Test Empty Tree Hashing
    console.log('🏃 Testing Empty Tree Hashing...');
    const emptyHash = GitTracker.getEmptyTreeHash(TEST_REPO_DIR);
    assert(!!emptyHash, 'Empty tree hash should not be empty');
    assert(emptyHash.length === 40, 'Empty tree hash should be 40 characters');
    console.log('✅ Empty Tree Hashing verified.');

    // 6. Test Workspace Trust Config
    console.log('🏃 Testing GlobalConfigManager Trust Settings...');
    GlobalConfigManager.untrustWorkspace(TEST_REPO_DIR);
    assert(GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === false, 'Workspace should be untrusted by default');

    GlobalConfigManager.trustWorkspace(TEST_REPO_DIR);
    assert(GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === true, 'Workspace should be trusted after trustWorkspace');

    GlobalConfigManager.untrustWorkspace(TEST_REPO_DIR);
    assert(GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === false, 'Workspace should be untrusted after untrustWorkspace');
    console.log('✅ GlobalConfigManager Trust verified.');

    // 7. Test AI Detection Heuristics
    console.log('🏃 Testing AIDetector Heuristics...');
    const aiCheck = AIDetector.detect(commit2, diff, TEST_REPO_DIR);
    assert(aiCheck.tool === 'cursor', `Expected tool 'cursor', got '${aiCheck.tool}'`);
    assert(aiCheck.confidence >= 0.9, 'Expected confidence score >= 0.9 for trailer-confirmed detection');
    assert(aiCheck.tier === 1, `Expected tier 1 (confirmed), got ${aiCheck.tier}`);
    console.log('✅ AIDetector verified.');

    // 8. Test Change Type Classification
    console.log('🏃 Testing MetricsClassifier...');
    const classification = MetricsClassifier.classify(diff);
    assert(classification.changeType === 'feature', `Expected changeType 'feature', got '${classification.changeType}'`);
    
    const classificationFix = MetricsClassifier.classify(diff, "fix bug in parser");
    assert(classificationFix.changeType === 'bugfix', `Expected changeType 'bugfix', got '${classificationFix.changeType}'`);
    console.log('✅ MetricsClassifier verified.');

    // 9. Test Storage Layer & Locking
    console.log('🏃 Testing StorageManager JSONL/CSV operations...');
    const session = {
      id: 'test-uuid-1',
      version: 1,
      timestamp: new Date().toISOString(),
      commitHash: commit2,
      parentCommitHash: commit1,
      captureMode: 'auto-hook' as const,
      aiTool: aiCheck.tool,
      aiToolConfidence: aiCheck.confidence,
      branchName: 'master',
      treeHashBefore: GitTracker.getTreeHash(commit1, TEST_REPO_DIR),
      treeHashAfter: GitTracker.getTreeHash(commit2, TEST_REPO_DIR),
      diff: {
        filesChanged: filteredFiles.length,
        totalInsertions: 25,
        totalDeletions: 0,
        netLines: 25,
        files: filteredFiles
      },
      changeType: classification.changeType,
      changeTypeConfidence: classification.confidence,
      testResult: null
    };

    StorageManager.appendSession(session, TEST_REPO_DIR);
    const loaded = await StorageManager.loadSessions(TEST_REPO_DIR);
    assert(loaded.length === 1, 'Expected 1 loaded session');
    assert(loaded[0].id === 'test-uuid-1', 'Loaded session ID mismatch');

    // 10. Test Transactional Session Update
    console.log('🏃 Testing StorageManager updateSessionSync...');
    StorageManager.updateSessionSync('test-uuid-1', (s) => {
      s.aiTool = 'copilot';
      s.annotation = {
        correctness: 4,
        completeness: 5,
        effortToIntegrate: 3,
        taskComplexity: 'medium',
        llmModelName: 'gpt-4o',
        notes: 'This has "quotes" and , commas'
      };
    }, TEST_REPO_DIR);

    const updatedSessions = await StorageManager.loadSessions(TEST_REPO_DIR);
    const targetSession = updatedSessions.find(s => s.id === 'test-uuid-1');
    assert(targetSession !== undefined, 'Target session not found after update');
    assert(targetSession!.aiTool === 'copilot', 'AI tool was not updated');
    assert(targetSession!.annotation!.correctness === 4, 'Correctness was not updated');
    assert(targetSession!.annotation!.taskComplexity === 'medium', 'Complexity was not updated');
    assert(targetSession!.annotation!.llmModelName === 'gpt-4o', 'Model variant was not updated');
    console.log('✅ StorageManager updateSessionSync verified.');

    // 11. Test Concurrent Appending (Locking check)
    console.log('🏃 Testing Concurrent StorageManager appends (locks validation)...');
    const session2 = { ...session, id: 'uuid-concurrent-2' };
    const session3 = { ...session, id: 'uuid-concurrent-3' };
    const session4 = { ...session, id: 'uuid-concurrent-4' };

    await Promise.all([
      StorageManager.appendSession(session2, TEST_REPO_DIR),
      StorageManager.appendSession(session3, TEST_REPO_DIR),
      StorageManager.appendSession(session4, TEST_REPO_DIR)
    ]);

    const concurrentLoaded = await StorageManager.loadSessions(TEST_REPO_DIR);
    assert(concurrentLoaded.length === 4, `Expected exactly 4 sessions, found ${concurrentLoaded.length}`);
    console.log('✅ Concurrent Session Locking verified.');

    // 12. Test Safe CSV Export Escaping
    console.log('🏃 Testing CSV safe quote escaping...');
    const csvPath = await StorageManager.exportToCsv(TEST_REPO_DIR);
    assert(fs.existsSync(csvPath), 'CSV file should be written');
    
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    assert(csvContent.includes('"This has ""quotes"" and , commas"'), 'Quotes and commas should be safely escaped in CSV');
    console.log('✅ CSV quote escaping verified.');

    // 13. Test Aggregator & Reporter
    console.log('🏃 Testing MetricsAnalyzer & ReportGenerator...');
    const stats = MetricsAnalyzer.analyze(concurrentLoaded);
    assert(stats.totalCommits === 4, `Expected total commits = 4, got ${stats.totalCommits}`);

    const reportFile = ReportGenerator.generateReport(stats, concurrentLoaded, TEST_REPO_DIR);
    assert(fs.existsSync(reportFile), 'Markdown report file should be written');
    console.log('✅ MetricsAnalyzer and ReportGenerator verified.');

    // ===================================================================
    // T0.5 — Trailer-first tiered AI detection (new block, added by T0.5)
    // ===================================================================
    console.log('\n🏃 [T0.5] Testing TrailerParser (pure, synthetic inputs)...');

    // Claude Code: Co-Authored-By trailer, case-insensitive key
    const claudeMatches = TrailerParser.parse(
      'Add feature\n\nCo-Authored-By: Claude <noreply@anthropic.com>'
    );
    assert(claudeMatches.length === 1 && claudeMatches[0].tool === 'claude-code', 'Claude trailer should match claude-code');
    assert(claudeMatches[0].pattern === 'trailer:claude-code', `Expected pattern trailer:claude-code, got ${claudeMatches[0].pattern}`);

    // Claude Code: "Generated with Claude Code" line (no formal trailer)
    const claudeGenMatches = TrailerParser.parse('Fix bug\n\n🤖 Generated with Claude Code');
    assert(claudeGenMatches.some(m => m.tool === 'claude-code'), 'Generated-with-Claude-Code line should match claude-code');

    // Copilot: bot-email co-authored-by trailer
    const copilotMatches = TrailerParser.parse(
      'Implement thing\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>'
    );
    assert(copilotMatches.some(m => m.tool === 'copilot'), 'Copilot bot-email trailer should match copilot');

    // Copilot: Agent-Logs-Url trailer (agent mode)
    const copilotAgentMatches = TrailerParser.parse('Refactor\n\nAgent-Logs-Url: https://example.com/logs/123');
    assert(copilotAgentMatches.some(m => m.tool === 'copilot'), 'Agent-Logs-Url trailer should match copilot');

    // Cursor trailer
    const cursorMatches = TrailerParser.parse(
      'Update docs\n\nCo-authored-by: Cursor <cursoragent@cursor.com>'
    );
    assert(cursorMatches.some(m => m.tool === 'cursor'), 'Cursor trailer should match cursor');

    // Codex: unverified-pattern reason
    const codexMatches = TrailerParser.parse(
      'Add tests\n\nCo-authored-by: Codex <noreply@openai.com>'
    );
    assert(codexMatches.some(m => m.tool === 'codex' && m.pattern === 'unverified-pattern'), 'Codex trailer should match codex with unverified-pattern');

    // Aider: author-name suffix convention (requires author name passed in)
    const aiderSuffixMatches = TrailerParser.parse('Quick fix', 'Jane Doe (aider)');
    assert(aiderSuffixMatches.some(m => m.tool === 'aider'), 'Aider author-name suffix should match aider');

    // Aider: message prefix convention
    const aiderPrefixMatches = TrailerParser.parse('aider: refactor module');
    assert(aiderPrefixMatches.some(m => m.tool === 'aider'), 'Aider message-prefix convention should match aider');

    // Assisted-by: agent:model trailer, model extraction
    const assistedMatches = TrailerParser.parse('Improve perf\n\nAssisted-by: claude:opus-4.6');
    assert(assistedMatches.length === 1 && assistedMatches[0].tool === 'claude-code', 'Assisted-by should resolve agent token to claude-code');
    assert(assistedMatches[0].model === 'opus-4.6', `Expected model opus-4.6, got ${assistedMatches[0].model}`);

    // No signal
    const noMatches = TrailerParser.parse('Just a normal commit message with no trailers');
    assert(noMatches.length === 0, 'Plain commit message should produce no trailer matches');

    console.log('✅ TrailerParser verified.');

    console.log('🏃 [T0.5] Testing AIDetector tiered confidence...');

    // Tier 1: trailer-confirmed Claude commit → claude-code, confidence >= 0.9, tier 1
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'trailer-claude.txt'), 'x'.repeat(5));
    execSync('git add .', { cwd: TEST_REPO_DIR });
    execFileSync('git', [
      'commit', '-m',
      'Add trailer-claude fixture\n\nCo-Authored-By: Claude <noreply@anthropic.com>'
    ], { cwd: TEST_REPO_DIR });
    const trailerClaudeCommit = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;
    const trailerClaudeParent = GitTracker.resolveRef('HEAD~1', TEST_REPO_DIR)!;
    const trailerClaudeDiff = GitTracker.getDiff(trailerClaudeParent, trailerClaudeCommit, TEST_REPO_DIR);
    const trailerClaudeResult = AIDetector.detect(trailerClaudeCommit, trailerClaudeDiff, TEST_REPO_DIR);
    assert(trailerClaudeResult.tool === 'claude-code', `Expected claude-code, got ${trailerClaudeResult.tool}`);
    assert(trailerClaudeResult.confidence >= 0.9, `Expected confidence >= 0.9, got ${trailerClaudeResult.confidence}`);
    assert(trailerClaudeResult.tier === 1, `Expected tier 1, got ${trailerClaudeResult.tier}`);
    assert(trailerClaudeResult.reasons.some(r => r.startsWith('trailer:')), 'Reasons should name the trailer signal');

    // Tier 3: velocity-only heuristic (rapid commit, no trailer) → unknown-ai, tier 3, confidence <= 0.5
    const veloBase = new Date();
    const veloParentDate = new Date(veloBase.getTime() - 10 * 1000).toISOString(); // 10s before child
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'velo-parent.txt'), 'seed\n');
    execSync('git add .', { cwd: TEST_REPO_DIR });
    execFileSync('git', ['commit', '-m', 'Velocity parent commit'], {
      cwd: TEST_REPO_DIR,
      env: { ...process.env, GIT_AUTHOR_DATE: veloParentDate, GIT_COMMITTER_DATE: veloParentDate }
    });
    const veloParentCommit = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;

    const veloChildDate = veloBase.toISOString();
    const veloLines = Array(25).fill('console.log("velocity");').join('\n') + '\n';
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'velo-child.txt'), veloLines);
    execSync('git add .', { cwd: TEST_REPO_DIR });
    execFileSync('git', ['commit', '-m', 'Velocity child commit, no trailer'], {
      cwd: TEST_REPO_DIR,
      env: { ...process.env, GIT_AUTHOR_DATE: veloChildDate, GIT_COMMITTER_DATE: veloChildDate }
    });
    const veloChildCommit = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;
    const veloDiff = GitTracker.getDiff(veloParentCommit, veloChildCommit, TEST_REPO_DIR);
    const veloResult = AIDetector.detect(veloChildCommit, veloDiff, TEST_REPO_DIR);
    assert(veloResult.tier === 3, `Expected tier 3 (heuristic), got ${veloResult.tier}`);
    assert(veloResult.confidence <= 0.5, `Expected confidence <= 0.5 for heuristic-only signal, got ${veloResult.confidence}`);
    assert(veloResult.reasons.some(r => r.startsWith('heuristic:velocity')), 'Reasons should name heuristic:velocity');

    // Tier 0: no-signal commit → none, confidence <= 0.3 (regression test for the fabricated-1.0 bug)
    fs.writeFileSync(path.join(TEST_REPO_DIR, 'no-signal.txt'), 'small change\n');
    execSync('git add .', { cwd: TEST_REPO_DIR });
    execFileSync('git', ['commit', '-m', 'A plain human commit with no AI signal whatsoever'], { cwd: TEST_REPO_DIR });
    const noSignalCommit = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;
    const noSignalParent = GitTracker.resolveRef('HEAD~1', TEST_REPO_DIR)!;
    const noSignalDiff = GitTracker.getDiff(noSignalParent, noSignalCommit, TEST_REPO_DIR);
    const noSignalResult = AIDetector.detect(noSignalCommit, noSignalDiff, TEST_REPO_DIR);
    assert(noSignalResult.tool === 'none', `Expected tool 'none', got ${noSignalResult.tool}`);
    assert(noSignalResult.tier === 0, `Expected tier 0, got ${noSignalResult.tier}`);
    assert(noSignalResult.confidence <= 0.3, `Expected confidence <= 0.3 (not fabricated 1.0), got ${noSignalResult.confidence}`);

    console.log('✅ AIDetector tiered confidence verified.');
    // =========================== end T0.5 block ===========================

    // ===================================================================
    // T0.4 — Claude Code capture: transcript path, JSONL parsing, repo
    // correlation (fixture-driven, no real home-dir access)
    // ===================================================================
    console.log('\n🏃 [T0.4] Testing slugifyCwd()...');
    assert(
      slugifyCwd('/Users/david/Documents/DevTrace') === '-Users-david-Documents-DevTrace',
      'slugifyCwd should replace / with - for a plain path'
    );
    assert(
      slugifyCwd('/Users/david/Desktop/claude_maxxing') === '-Users-david-Desktop-claude-maxxing',
      'slugifyCwd should replace underscores with - (verified empirically)'
    );
    assert(
      slugifyCwd('/Users/david/Documents/orbit/.claude/worktrees/ux-overhaul') ===
        '-Users-david-Documents-orbit--claude-worktrees-ux-overhaul',
      'slugifyCwd should replace . with - too, producing -- at a /. boundary (verified empirically)'
    );
    console.log('✅ slugifyCwd verified against empirically-observed real transcript directory names.');

    console.log('🏃 [T0.4] Testing ClaudeCaptureSource prompt extraction...');
    cleanClaudeFixtures();
    const repoACwd = '/fixture/repo-a';
    const repoBCwd = '/fixture/repo-b';
    const repoADir = path.join(CLAUDE_FIXTURE_DIR, slugifyCwd(repoACwd));
    const repoBDir = path.join(CLAUDE_FIXTURE_DIR, slugifyCwd(repoBCwd));

    // Older session for repo A (should be superseded by the newer one below).
    writeClaudeTranscript(path.join(repoADir, 'session-old.jsonl'), {
      sessionId: 'session-old',
      userPrompt: 'An older prompt that should not win.',
      model: 'claude-opus-4-7',
      timestampBase: Date.now() - 60_000
    });
    // Newest session for repo A: this is the one extraction should return.
    writeClaudeTranscript(path.join(repoADir, 'session-new.jsonl'), {
      sessionId: 'session-new',
      userPrompt: 'Implement the retro-scan MVP for repo A.',
      model: 'claude-sonnet-5',
      timestampBase: Date.now()
    });

    const sourceA = new ClaudeCaptureSource(CLAUDE_FIXTURE_DIR);
    const resultA = sourceA.getLatestPrompt(repoACwd);
    assert(resultA !== null, 'Expected a prompt result for repo A');
    assert(
      resultA!.promptText === 'Implement the retro-scan MVP for repo A.',
      `Expected newest-session prompt text, got: ${resultA?.promptText}`
    );
    assert(resultA!.model === 'claude-sonnet-5', `Expected model claude-sonnet-5, got ${resultA?.model}`);
    assert(resultA!.sessionId === 'session-new', `Expected sessionId session-new, got ${resultA?.sessionId}`);
    console.log('✅ Correct prompt/model/session extraction from newest fixture transcript.');

    console.log('🏃 [T0.4] Testing repo correlation (two project dirs, only matching cwd used)...');
    writeClaudeTranscript(path.join(repoBDir, 'session-b.jsonl'), {
      sessionId: 'session-b',
      userPrompt: 'This prompt belongs to a completely different repo.',
      model: 'claude-opus-4-7',
      timestampBase: Date.now() + 120_000 // even newer than repo A's, but must not leak across repos
    });

    const resultAAfterB = sourceA.getLatestPrompt(repoACwd);
    assert(resultAAfterB !== null, 'Expected repo A result to still resolve after repo B fixture added');
    assert(
      resultAAfterB!.promptText === 'Implement the retro-scan MVP for repo A.',
      'Repo A extraction must not be contaminated by repo B\'s newer transcript (cross-project contamination regression test)'
    );

    const resultB = sourceA.getLatestPrompt(repoBCwd);
    assert(resultB !== null, 'Expected a prompt result for repo B');
    assert(
      resultB!.promptText === 'This prompt belongs to a completely different repo.',
      `Expected repo B prompt text, got: ${resultB?.promptText}`
    );
    console.log('✅ Repo correlation verified: each cwd only sees its own slugified project dir.');

    console.log('🏃 [T0.4] Testing malformed-line tolerance...');
    const repoCCwd = '/fixture/repo-c';
    const repoCDir = path.join(CLAUDE_FIXTURE_DIR, slugifyCwd(repoCCwd));
    fs.mkdirSync(repoCDir, { recursive: true });
    const malformedContent = [
      '{not valid json at all',
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'Valid prompt despite neighbors.' }, sessionId: 'session-c', timestamp: new Date().toISOString() }),
      '',
      '   ',
      '{"type":"assistant","message":{"model":"claude-sonnet-5"',  // truncated/malformed
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(repoCDir, 'session-c.jsonl'), malformedContent);

    const resultC = sourceA.getLatestPrompt(repoCCwd);
    assert(resultC !== null, 'Expected malformed-line-tolerant parse to still find the valid prompt');
    assert(
      resultC!.promptText === 'Valid prompt despite neighbors.',
      `Expected valid prompt extracted despite malformed neighboring lines, got: ${resultC?.promptText}`
    );
    console.log('✅ Malformed JSONL lines are skipped, not fatal.');

    console.log('🏃 [T0.4] Testing absent-dir -> null...');
    const resultMissing = sourceA.getLatestPrompt('/fixture/repo-does-not-exist');
    assert(resultMissing === null, 'Expected null when the project directory does not exist');

    const sourceMissingBase = new ClaudeCaptureSource(path.join(CLAUDE_FIXTURE_DIR, 'nonexistent-base'));
    const resultMissingBase = sourceMissingBase.getLatestPrompt(repoACwd);
    assert(resultMissingBase === null, 'Expected null when the base directory itself does not exist');
    console.log('✅ Absent project/base directory gracefully returns null.');

    cleanClaudeFixtures();
    console.log('✅ [T0.4] Claude Code capture verified (fixture-driven, no real home-dir access).');
    // =========================== end T0.4 block ===========================

    console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY! 100% of integration checks validated.');
  } catch (error) {
    console.error(`\n❌ TEST FAILURE: ${(error as Error).message}`);
    process.exit(1);
  } finally {
    cleanTestRepo();
    cleanClaudeFixtures();
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

runTests();
