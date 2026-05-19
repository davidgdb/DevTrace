import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitTracker } from '../git';
import { IgnoreFilter } from '../ignore';
import { AIDetector } from '../detector';
import { StorageManager } from '../storage';
import { MetricsAnalyzer } from '../analyzer';
import { ReportGenerator } from '../reporter';
import { MetricsClassifier } from '../metrics';

const TEST_REPO_DIR = path.join(process.cwd(), 'temp_test_git_repo');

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
    execSync('git add . && git commit -m "Add index file and cursor AI key"', { cwd: TEST_REPO_DIR });
    const commit2 = GitTracker.resolveRef('HEAD', TEST_REPO_DIR)!;

    const diff = GitTracker.getDiff(commit1, commit2, TEST_REPO_DIR);
    assert(diff.filesChanged === 2, `Expected 2 files changed, found ${diff.filesChanged}`);
    
    // Apply ignore filters to diff
    const filteredFiles = diff.files.filter(f => !ignoreFilter.shouldIgnore(f.path));
    assert(filteredFiles.length === 1, `Expected 1 filtered file change, found ${filteredFiles.length}`);
    assert(filteredFiles[0].path === 'index.ts', 'Expected only index.ts to remain');
    console.log('✅ GitTracker diffing and filtering verified.');

    // 4. Test AI Detection Heuristics
    console.log('🏃 Testing AIDetector Heuristics...');
    // Commit message mentions "cursor"
    const aiCheck = AIDetector.detect(commit2, diff, TEST_REPO_DIR);
    assert(aiCheck.tool === 'cursor', `Expected tool 'cursor', got '${aiCheck.tool}'`);
    assert(aiCheck.confidence >= 0.7, 'Expected confidence score >= 0.7');
    console.log('✅ AIDetector verified.');

    // 5. Test Change Type Classification
    console.log('🏃 Testing MetricsClassifier...');
    const classification = MetricsClassifier.classify(diff);
    // Since we created index.ts, it's categorized as a feature change
    assert(classification.changeType === 'feature', `Expected changeType 'feature', got '${classification.changeType}'`);
    console.log('✅ MetricsClassifier verified.');

    // 6. Test Storage Layer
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
      branchName: 'main',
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

    const csvPath = await StorageManager.exportToCsv(TEST_REPO_DIR);
    assert(fs.existsSync(csvPath), 'CSV file should be written');
    console.log('✅ StorageManager verified.');

    // 7. Test Aggregator & Reporter
    console.log('🏃 Testing MetricsAnalyzer & ReportGenerator...');
    const stats = MetricsAnalyzer.analyze(loaded);
    assert(stats.totalCommits === 1, 'Expected total commits aggregate = 1');
    assert(stats.aiCommits === 1, 'Expected AI commits count = 1');

    const reportFile = ReportGenerator.generateReport(stats, loaded, TEST_REPO_DIR);
    assert(fs.existsSync(reportFile), 'Markdown report file should be written');
    console.log('✅ MetricsAnalyzer and ReportGenerator verified.');

    console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY! 100% of integration checks validated.');
  } catch (error) {
    console.error(`\n❌ TEST FAILURE: ${(error as Error).message}`);
    process.exit(1);
  } finally {
    cleanTestRepo();
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

runTests();
