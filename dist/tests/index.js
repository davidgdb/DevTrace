"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const git_1 = require("../git");
const ignore_1 = require("../ignore");
const detector_1 = require("../detector");
const storage_1 = require("../storage");
const analyzer_1 = require("../analyzer");
const reporter_1 = require("../reporter");
const metrics_1 = require("../metrics");
const config_1 = require("../config");
const TEST_REPO_DIR = path.join(process.cwd(), 'temp_test_git_repo');
function setupTestRepo() {
    if (fs.existsSync(TEST_REPO_DIR)) {
        fs.rmSync(TEST_REPO_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(TEST_REPO_DIR, { recursive: true });
    // Init Git repo
    (0, child_process_1.execSync)('git init', { cwd: TEST_REPO_DIR });
    (0, child_process_1.execSync)('git config user.name "Test Bot"', { cwd: TEST_REPO_DIR });
    (0, child_process_1.execSync)('git config user.email "bot@test.com"', { cwd: TEST_REPO_DIR });
}
function cleanTestRepo() {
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
        const ignoreFilter = new ignore_1.IgnoreFilter(TEST_REPO_DIR);
        assert(ignoreFilter.shouldIgnore('package-lock.json') === true, 'Default lockfile should be ignored');
        assert(ignoreFilter.shouldIgnore('src/index.ts') === false, 'Source file should not be ignored');
        assert(ignoreFilter.shouldIgnore('secret.key') === true, 'Exclusion in .devtraceignore should be ignored');
        assert(ignoreFilter.shouldIgnore('app.log') === true, 'Wildcard file should be ignored');
        console.log('✅ IgnoreFilter verified.');
        // 3. Test Git Operations & Diff Tracker
        console.log('🏃 Testing GitTracker & Commit Operations...');
        // Create initial commit
        fs.writeFileSync(path.join(TEST_REPO_DIR, 'README.md'), '# Mock Project\n');
        (0, child_process_1.execSync)('git add . && git commit -m "Initial commit"', { cwd: TEST_REPO_DIR });
        const commit1 = git_1.GitTracker.resolveRef('HEAD', TEST_REPO_DIR);
        // Create secondary commit
        const mockCode = Array(25).fill('console.log("hello");').join('\n') + '\n';
        fs.writeFileSync(path.join(TEST_REPO_DIR, 'index.ts'), mockCode);
        fs.writeFileSync(path.join(TEST_REPO_DIR, 'secret.key'), '123456');
        (0, child_process_1.execSync)('git add . && git commit -m "Add index file and cursor AI key"', { cwd: TEST_REPO_DIR });
        const commit2 = git_1.GitTracker.resolveRef('HEAD', TEST_REPO_DIR);
        const diff = git_1.GitTracker.getDiff(commit1, commit2, TEST_REPO_DIR);
        assert(diff.filesChanged === 2, `Expected 2 files changed, found ${diff.filesChanged}`);
        // Apply ignore filters to diff
        const filteredFiles = diff.files.filter(f => !ignoreFilter.shouldIgnore(f.path));
        assert(filteredFiles.length === 1, `Expected 1 filtered file change, found ${filteredFiles.length}`);
        assert(filteredFiles[0].path === 'index.ts', 'Expected only index.ts to remain');
        console.log('✅ GitTracker diffing and filtering verified.');
        // 4. Test Merge Commit Detection
        console.log('🏃 Testing Git Merge Commit Detection...');
        (0, child_process_1.execSync)('git checkout -b branch1', { cwd: TEST_REPO_DIR });
        fs.writeFileSync(path.join(TEST_REPO_DIR, 'file1.txt'), 'content1');
        (0, child_process_1.execSync)('git add . && git commit -m "Commit branch1"', { cwd: TEST_REPO_DIR });
        (0, child_process_1.execSync)('git checkout master || git checkout main', { cwd: TEST_REPO_DIR });
        fs.writeFileSync(path.join(TEST_REPO_DIR, 'file2.txt'), 'content2');
        (0, child_process_1.execSync)('git add . && git commit -m "Commit master"', { cwd: TEST_REPO_DIR });
        const commitMaster = git_1.GitTracker.resolveRef('HEAD', TEST_REPO_DIR);
        (0, child_process_1.execSync)('git merge branch1 --no-edit', { cwd: TEST_REPO_DIR });
        const commitMerge = git_1.GitTracker.resolveRef('HEAD', TEST_REPO_DIR);
        assert(git_1.GitTracker.isMergeCommit(commitMerge, TEST_REPO_DIR) === true, 'Expected merge commit to be detected');
        assert(git_1.GitTracker.isMergeCommit(commitMaster, TEST_REPO_DIR) === false, 'Expected regular commit not to be merge');
        console.log('✅ Git Merge Commit Detection verified.');
        // 5. Test Empty Tree Hashing
        console.log('🏃 Testing Empty Tree Hashing...');
        const emptyHash = git_1.GitTracker.getEmptyTreeHash(TEST_REPO_DIR);
        assert(!!emptyHash, 'Empty tree hash should not be empty');
        assert(emptyHash.length === 40, 'Empty tree hash should be 40 characters');
        console.log('✅ Empty Tree Hashing verified.');
        // 6. Test Workspace Trust Config
        console.log('🏃 Testing GlobalConfigManager Trust Settings...');
        config_1.GlobalConfigManager.untrustWorkspace(TEST_REPO_DIR);
        assert(config_1.GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === false, 'Workspace should be untrusted by default');
        config_1.GlobalConfigManager.trustWorkspace(TEST_REPO_DIR);
        assert(config_1.GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === true, 'Workspace should be trusted after trustWorkspace');
        config_1.GlobalConfigManager.untrustWorkspace(TEST_REPO_DIR);
        assert(config_1.GlobalConfigManager.isWorkspaceTrusted(TEST_REPO_DIR) === false, 'Workspace should be untrusted after untrustWorkspace');
        console.log('✅ GlobalConfigManager Trust verified.');
        // 7. Test AI Detection Heuristics
        console.log('🏃 Testing AIDetector Heuristics...');
        const aiCheck = detector_1.AIDetector.detect(commit2, diff, TEST_REPO_DIR);
        assert(aiCheck.tool === 'cursor', `Expected tool 'cursor', got '${aiCheck.tool}'`);
        assert(aiCheck.confidence >= 0.7, 'Expected confidence score >= 0.7');
        console.log('✅ AIDetector verified.');
        // 8. Test Change Type Classification
        console.log('🏃 Testing MetricsClassifier...');
        const classification = metrics_1.MetricsClassifier.classify(diff);
        assert(classification.changeType === 'feature', `Expected changeType 'feature', got '${classification.changeType}'`);
        const classificationFix = metrics_1.MetricsClassifier.classify(diff, "fix bug in parser");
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
            captureMode: 'auto-hook',
            aiTool: aiCheck.tool,
            aiToolConfidence: aiCheck.confidence,
            branchName: 'master',
            treeHashBefore: git_1.GitTracker.getTreeHash(commit1, TEST_REPO_DIR),
            treeHashAfter: git_1.GitTracker.getTreeHash(commit2, TEST_REPO_DIR),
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
        storage_1.StorageManager.appendSession(session, TEST_REPO_DIR);
        const loaded = await storage_1.StorageManager.loadSessions(TEST_REPO_DIR);
        assert(loaded.length === 1, 'Expected 1 loaded session');
        assert(loaded[0].id === 'test-uuid-1', 'Loaded session ID mismatch');
        // 10. Test Transactional Session Update
        console.log('🏃 Testing StorageManager updateSessionSync...');
        storage_1.StorageManager.updateSessionSync('test-uuid-1', (s) => {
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
        const updatedSessions = await storage_1.StorageManager.loadSessions(TEST_REPO_DIR);
        const targetSession = updatedSessions.find(s => s.id === 'test-uuid-1');
        assert(targetSession !== undefined, 'Target session not found after update');
        assert(targetSession.aiTool === 'copilot', 'AI tool was not updated');
        assert(targetSession.annotation.correctness === 4, 'Correctness was not updated');
        assert(targetSession.annotation.taskComplexity === 'medium', 'Complexity was not updated');
        assert(targetSession.annotation.llmModelName === 'gpt-4o', 'Model variant was not updated');
        console.log('✅ StorageManager updateSessionSync verified.');
        // 11. Test Concurrent Appending (Locking check)
        console.log('🏃 Testing Concurrent StorageManager appends (locks validation)...');
        const session2 = { ...session, id: 'uuid-concurrent-2' };
        const session3 = { ...session, id: 'uuid-concurrent-3' };
        const session4 = { ...session, id: 'uuid-concurrent-4' };
        await Promise.all([
            storage_1.StorageManager.appendSession(session2, TEST_REPO_DIR),
            storage_1.StorageManager.appendSession(session3, TEST_REPO_DIR),
            storage_1.StorageManager.appendSession(session4, TEST_REPO_DIR)
        ]);
        const concurrentLoaded = await storage_1.StorageManager.loadSessions(TEST_REPO_DIR);
        assert(concurrentLoaded.length === 4, `Expected exactly 4 sessions, found ${concurrentLoaded.length}`);
        console.log('✅ Concurrent Session Locking verified.');
        // 12. Test Safe CSV Export Escaping
        console.log('🏃 Testing CSV safe quote escaping...');
        const csvPath = await storage_1.StorageManager.exportToCsv(TEST_REPO_DIR);
        assert(fs.existsSync(csvPath), 'CSV file should be written');
        const csvContent = fs.readFileSync(csvPath, 'utf8');
        assert(csvContent.includes('"This has ""quotes"" and , commas"'), 'Quotes and commas should be safely escaped in CSV');
        console.log('✅ CSV quote escaping verified.');
        // 13. Test Aggregator & Reporter
        console.log('🏃 Testing MetricsAnalyzer & ReportGenerator...');
        const stats = analyzer_1.MetricsAnalyzer.analyze(concurrentLoaded);
        assert(stats.totalCommits === 4, `Expected total commits = 4, got ${stats.totalCommits}`);
        const reportFile = reporter_1.ReportGenerator.generateReport(stats, concurrentLoaded, TEST_REPO_DIR);
        assert(fs.existsSync(reportFile), 'Markdown report file should be written');
        console.log('✅ MetricsAnalyzer and ReportGenerator verified.');
        console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY! 100% of integration checks validated.');
    }
    catch (error) {
        console.error(`\n❌ TEST FAILURE: ${error.message}`);
        process.exit(1);
    }
    finally {
        cleanTestRepo();
    }
}
function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}
runTests();
