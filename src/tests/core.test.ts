import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitTracker } from '../git';
import { IgnoreFilter } from '../ignore';
import { AIDetector } from '../detector';
import { StorageManager } from '../storage';
import { MetricsAnalyzer } from '../analyzer';
import { ReportGenerator } from '../reporter';
import { MetricsClassifier } from '../metrics';
import { GlobalConfigManager } from '../config';
import { TraceSession } from '../types';
import { makeTempDir, removeDir, initGitRepo } from './helpers';

// This suite exercises the "core" pipeline: ignore filtering, git diffing,
// merge detection, empty-tree hashing, workspace trust config, AI detection,
// change-type classification, storage (append/load/update/lock/CSV export),
// and the analyzer/reporter. All state lives under a fresh temp git repo
// (never the real project cwd) and a fresh DEVTRACE_HOME (never ~/.devtrace).

let repoDir: string;
let devtraceHome: string;
let prevDevtraceHome: string | undefined;

test('core pipeline', async (t) => {
  repoDir = makeTempDir('core-repo');
  devtraceHome = makeTempDir('core-home');
  prevDevtraceHome = process.env.DEVTRACE_HOME;
  process.env.DEVTRACE_HOME = devtraceHome;
  initGitRepo(repoDir);

  await t.test('IgnoreFilter', () => {
    fs.writeFileSync(path.join(repoDir, '.devtraceignore'), 'secret.key\n*.log\nnode_modules/\n');
    const ignoreFilter = new IgnoreFilter(repoDir);

    assert.equal(ignoreFilter.shouldIgnore('package-lock.json'), true, 'Default lockfile should be ignored');
    assert.equal(ignoreFilter.shouldIgnore('src/index.ts'), false, 'Source file should not be ignored');
    assert.equal(ignoreFilter.shouldIgnore('secret.key'), true, 'Exclusion in .devtraceignore should be ignored');
    assert.equal(ignoreFilter.shouldIgnore('app.log'), true, 'Wildcard file should be ignored');
  });

  let commit1: string;
  let commit2: string;
  let diff: ReturnType<typeof GitTracker.getDiff>;
  let filteredFiles: ReturnType<typeof GitTracker.getDiff>['files'];

  await t.test('GitTracker & Commit Operations', () => {
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Mock Project\n');
    execSync('git add . && git commit -m "Initial commit"', { cwd: repoDir });
    commit1 = GitTracker.resolveRef('HEAD', repoDir)!;

    const mockCode = Array(25).fill('console.log("hello");').join('\n') + '\n';
    fs.writeFileSync(path.join(repoDir, 'index.ts'), mockCode);
    fs.writeFileSync(path.join(repoDir, 'secret.key'), '123456');
    execSync('git add .', { cwd: repoDir });
    execFileSync('git', [
      'commit', '-m',
      'Add index file and cursor AI key\n\nCo-authored-by: Cursor <cursoragent@cursor.com>'
    ], { cwd: repoDir });
    commit2 = GitTracker.resolveRef('HEAD', repoDir)!;

    diff = GitTracker.getDiff(commit1, commit2, repoDir);
    assert.equal(diff.filesChanged, 2, `Expected 2 files changed, found ${diff.filesChanged}`);

    const ignoreFilter = new IgnoreFilter(repoDir);
    filteredFiles = diff.files.filter(f => !ignoreFilter.shouldIgnore(f.path));
    assert.equal(filteredFiles.length, 1, `Expected 1 filtered file change, found ${filteredFiles.length}`);
    assert.equal(filteredFiles[0].path, 'index.ts', 'Expected only index.ts to remain');
  });

  await t.test('Git Merge Commit Detection', () => {
    execSync('git checkout -b branch1', { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'file1.txt'), 'content1');
    execSync('git add . && git commit -m "Commit branch1"', { cwd: repoDir });

    execSync('git checkout master || git checkout main', { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'file2.txt'), 'content2');
    execSync('git add . && git commit -m "Commit master"', { cwd: repoDir });
    const commitMaster = GitTracker.resolveRef('HEAD', repoDir)!;

    execSync('git merge branch1 --no-edit', { cwd: repoDir });
    const commitMerge = GitTracker.resolveRef('HEAD', repoDir)!;

    assert.equal(GitTracker.isMergeCommit(commitMerge, repoDir), true, 'Expected merge commit to be detected');
    assert.equal(GitTracker.isMergeCommit(commitMaster, repoDir), false, 'Expected regular commit not to be merge');
  });

  await t.test('Empty Tree Hashing', () => {
    const emptyHash = GitTracker.getEmptyTreeHash(repoDir);
    assert.ok(!!emptyHash, 'Empty tree hash should not be empty');
    assert.equal(emptyHash.length, 40, 'Empty tree hash should be 40 characters');
  });

  await t.test('GlobalConfigManager Trust Settings (isolated DEVTRACE_HOME)', () => {
    GlobalConfigManager.untrustWorkspace(repoDir);
    assert.equal(GlobalConfigManager.isWorkspaceTrusted(repoDir), false, 'Workspace should be untrusted by default');

    GlobalConfigManager.trustWorkspace(repoDir);
    assert.equal(GlobalConfigManager.isWorkspaceTrusted(repoDir), true, 'Workspace should be trusted after trustWorkspace');

    GlobalConfigManager.untrustWorkspace(repoDir);
    assert.equal(GlobalConfigManager.isWorkspaceTrusted(repoDir), false, 'Workspace should be untrusted after untrustWorkspace');

    // Verify the global config file actually landed under DEVTRACE_HOME, not ~/.devtrace.
    const globalConfigPath = path.join(devtraceHome, 'global_config.json');
    assert.ok(fs.existsSync(globalConfigPath), 'Global config should be written under DEVTRACE_HOME');
  });

  let aiCheck: ReturnType<typeof AIDetector.detect>;

  await t.test('AIDetector Heuristics', () => {
    aiCheck = AIDetector.detect(commit2, diff, repoDir);
    assert.equal(aiCheck.tool, 'cursor', `Expected tool 'cursor', got '${aiCheck.tool}'`);
    assert.ok(aiCheck.confidence >= 0.9, 'Expected confidence score >= 0.9 for trailer-confirmed detection');
    assert.equal(aiCheck.tier, 1, `Expected tier 1 (confirmed), got ${aiCheck.tier}`);
  });

  await t.test('MetricsClassifier', () => {
    const classification = MetricsClassifier.classify(diff);
    assert.equal(classification.changeType, 'feature', `Expected changeType 'feature', got '${classification.changeType}'`);

    const classificationFix = MetricsClassifier.classify(diff, 'fix bug in parser');
    assert.equal(classificationFix.changeType, 'bugfix', `Expected changeType 'bugfix', got '${classificationFix.changeType}'`);
  });

  let session: TraceSession;

  await t.test('StorageManager JSONL/CSV operations', async () => {
    const classification = MetricsClassifier.classify(diff);
    session = {
      id: 'test-uuid-1',
      version: 1,
      timestamp: new Date().toISOString(),
      commitHash: commit2,
      parentCommitHash: commit1,
      captureMode: 'auto-hook',
      aiTool: aiCheck.tool,
      aiToolConfidence: aiCheck.confidence,
      branchName: 'master',
      treeHashBefore: GitTracker.getTreeHash(commit1, repoDir),
      treeHashAfter: GitTracker.getTreeHash(commit2, repoDir),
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

    StorageManager.appendSession(session, repoDir);
    const loaded = await StorageManager.loadSessions(repoDir);
    assert.equal(loaded.length, 1, 'Expected 1 loaded session');
    assert.equal(loaded[0].id, 'test-uuid-1', 'Loaded session ID mismatch');
  });

  await t.test('StorageManager updateSessionSync', async () => {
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
    }, repoDir);

    const updatedSessions = await StorageManager.loadSessions(repoDir);
    const targetSession = updatedSessions.find(s => s.id === 'test-uuid-1');
    assert.ok(targetSession !== undefined, 'Target session not found after update');
    assert.equal(targetSession!.aiTool, 'copilot', 'AI tool was not updated');
    assert.equal(targetSession!.annotation!.correctness, 4, 'Correctness was not updated');
    assert.equal(targetSession!.annotation!.taskComplexity, 'medium', 'Complexity was not updated');
    assert.equal(targetSession!.annotation!.llmModelName, 'gpt-4o', 'Model variant was not updated');
  });

  let concurrentLoaded: TraceSession[];

  await t.test('Concurrent StorageManager appends (locking check)', async () => {
    const session2 = { ...session, id: 'uuid-concurrent-2' };
    const session3 = { ...session, id: 'uuid-concurrent-3' };
    const session4 = { ...session, id: 'uuid-concurrent-4' };

    await Promise.all([
      StorageManager.appendSession(session2, repoDir),
      StorageManager.appendSession(session3, repoDir),
      StorageManager.appendSession(session4, repoDir)
    ]);

    concurrentLoaded = await StorageManager.loadSessions(repoDir);
    assert.equal(concurrentLoaded.length, 4, `Expected exactly 4 sessions, found ${concurrentLoaded.length}`);
  });

  await t.test('CSV safe quote escaping', async () => {
    const csvPath = await StorageManager.exportToCsv(repoDir);
    assert.ok(fs.existsSync(csvPath), 'CSV file should be written');

    const csvContent = fs.readFileSync(csvPath, 'utf8');
    assert.ok(csvContent.includes('"This has ""quotes"" and , commas"'), 'Quotes and commas should be safely escaped in CSV');
  });

  await t.test('MetricsAnalyzer & ReportGenerator', () => {
    const stats = MetricsAnalyzer.analyze(concurrentLoaded);
    assert.equal(stats.totalCommits, 4, `Expected total commits = 4, got ${stats.totalCommits}`);

    const reportFile = ReportGenerator.generateReport(stats, concurrentLoaded, repoDir);
    assert.ok(fs.existsSync(reportFile), 'Markdown report file should be written');
  });

  t.after(() => {
    removeDir(repoDir);
    removeDir(devtraceHome);
    if (prevDevtraceHome === undefined) {
      delete process.env.DEVTRACE_HOME;
    } else {
      process.env.DEVTRACE_HOME = prevDevtraceHome;
    }
  });
});
