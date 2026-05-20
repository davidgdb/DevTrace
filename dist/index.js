#!/usr/bin/env node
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
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const detector_1 = require("./detector");
const git_1 = require("./git");
const hooks_1 = require("./hooks");
const ignore_1 = require("./ignore");
const metrics_1 = require("./metrics");
const reporter_1 = require("./reporter");
const storage_1 = require("./storage");
const test_runner_1 = require("./test_runner");
const cli_1 = require("./cli");
const config_1 = require("./config");
const chat_1 = require("./chat");
const analyzer_1 = require("./analyzer");
async function run() {
    const args = process.argv.slice(2);
    let command = args[0] || 'status';
    // Handle 'hook' subcommand alias as documented in the README
    if (command === 'hook') {
        const sub = args[1];
        if (sub === 'install') {
            command = 'init';
        }
        else if (sub === 'uninstall') {
            command = 'uninstall';
        }
    }
    // Resolve target workspace (repository root) to support execution from subdirectories
    const rawCwd = process.cwd();
    const cwd = git_1.GitTracker.getRepositoryRoot(rawCwd);
    switch (command) {
        case 'init': {
            console.log('\n🚀 Initializing DevTrace-AI Empirical Logging Framework...');
            // Save configuration
            config_1.ConfigManager.saveConfig(config_1.DEFAULT_CONFIG, cwd);
            console.log(`✅ Configuration saved to: devtrace.config.json`);
            // Create storage directory
            const config = config_1.ConfigManager.loadConfig(cwd);
            const storageDir = path.join(cwd, config.storageDir);
            if (!fs.existsSync(storageDir)) {
                fs.mkdirSync(storageDir, { recursive: true });
            }
            // Install Hook
            try {
                const hookPath = hooks_1.HookManager.installHook(cwd);
                console.log(`✅ Git post-commit hook successfully installed at: ${hookPath}`);
            }
            catch (err) {
                console.error(`❌ Failed to install git hook: ${err.message}`);
                process.exit(1);
            }
            console.log('\n🎉 Setup complete! DevTrace-AI will now automatically record metadata on every commit in the background.');
            break;
        }
        case 'post-commit': {
            // Automatic execution triggered by git hook
            const currentCommit = git_1.GitTracker.resolveRef('HEAD', cwd);
            if (!currentCommit) {
                process.exit(0);
            }
            // Skip merge commits
            if (git_1.GitTracker.isMergeCommit(currentCommit, cwd)) {
                process.exit(0);
            }
            const config = config_1.ConfigManager.loadConfig(cwd);
            // Resolve parent commit (use empty tree if initial commit)
            const parentCommit = git_1.GitTracker.resolveRef('HEAD~1', cwd) || git_1.GitTracker.getEmptyTreeHash(cwd);
            // Get raw diff
            const rawDiff = git_1.GitTracker.getDiff(parentCommit, currentCommit, cwd);
            // Filter out ignored files
            const ignoreFilter = new ignore_1.IgnoreFilter(cwd, config.storageDir);
            const filteredFiles = rawDiff.files.filter(f => !ignoreFilter.shouldIgnore(f.path));
            // If no code files changed, skip logging to avoid database spam
            if (filteredFiles.length === 0) {
                process.exit(0);
            }
            const totalInsertions = filteredFiles.reduce((sum, f) => sum + f.insertions, 0);
            const totalDeletions = filteredFiles.reduce((sum, f) => sum + f.deletions, 0);
            const filteredDiff = {
                filesChanged: filteredFiles.length,
                totalInsertions,
                totalDeletions,
                netLines: totalInsertions - totalDeletions,
                files: filteredFiles
            };
            // Run tests safely matching trust restrictions
            let testResult = null;
            const detectedCmd = test_runner_1.TestRunner.detectTestCommand(cwd);
            const configuredCmd = config.testCommand;
            const isTrusted = config_1.GlobalConfigManager.isWorkspaceTrusted(cwd);
            if (configuredCmd || detectedCmd) {
                if (isTrusted) {
                    testResult = test_runner_1.TestRunner.runTests(cwd);
                }
                else {
                    const cmdName = configuredCmd || detectedCmd;
                    console.warn(`[DevTrace] Skipped test command "${cmdName}" because this workspace is untrusted.`);
                    console.warn(`[DevTrace] Run 'devtrace trust' to trust this workspace and allow test execution.`);
                }
            }
            // Resolve commit metadata for classification
            const commitMeta = git_1.GitTracker.getCommitMetadata(currentCommit, cwd);
            // Detect AI presence and change classification
            const aiDetection = detector_1.AIDetector.detect(currentCommit, filteredDiff, cwd);
            const classification = metrics_1.MetricsClassifier.classify(filteredDiff, commitMeta.message);
            // Attempt auto-parsing of chat/prompt histories
            let autoPromptText = '';
            if (aiDetection.tool === 'claude-code') {
                const claudeChat = chat_1.ChatLogParser.parseLatestClaudeCode();
                if (claudeChat)
                    autoPromptText = claudeChat.promptText;
            }
            else if (aiDetection.tool === 'cursor') {
                const cursorChat = chat_1.ChatLogParser.parseLatestCursorChat();
                if (cursorChat)
                    autoPromptText = cursorChat.promptText;
            }
            const session = {
                id: crypto.randomUUID(),
                version: 1,
                timestamp: new Date().toISOString(),
                commitHash: currentCommit,
                parentCommitHash: parentCommit,
                captureMode: 'auto-hook',
                aiTool: aiDetection.tool,
                aiToolConfidence: aiDetection.confidence,
                branchName: git_1.GitTracker.getCurrentBranch(cwd),
                treeHashBefore: git_1.GitTracker.getTreeHash(parentCommit, cwd),
                treeHashAfter: git_1.GitTracker.getTreeHash(currentCommit, cwd),
                diff: filteredDiff,
                changeType: classification.changeType,
                changeTypeConfidence: classification.confidence,
                testResult,
                annotation: autoPromptText ? { promptText: autoPromptText } : undefined
            };
            storage_1.StorageManager.appendSession(session, cwd);
            // Regenerate reports
            const sessions = await storage_1.StorageManager.loadSessions(cwd);
            const stats = analyzer_1.MetricsAnalyzer.analyze(sessions);
            reporter_1.ReportGenerator.generateReport(stats, sessions, cwd);
            break;
        }
        case 'annotate': {
            const sessions = await storage_1.StorageManager.loadSessions(cwd);
            if (sessions.length === 0) {
                console.log('❌ No traced sessions found. Make some commits first!');
                process.exit(1);
            }
            // Check if CLI flags were provided
            const flagMap = {};
            for (let i = 0; i < args.length; i++) {
                if (args[i].startsWith('--')) {
                    const key = args[i].substring(2);
                    const val = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : 'true';
                    flagMap[key] = val;
                }
            }
            const targetId = flagMap.id;
            const lastSession = targetId ? (sessions.find(s => s.id === targetId) || sessions[sessions.length - 1]) : sessions[sessions.length - 1];
            if (Object.keys(flagMap).length > 0 && !flagMap.id) {
                // We have flags (excluding just --id)
                const correctness = flagMap.correctness ? parseInt(flagMap.correctness, 10) : undefined;
                const completeness = flagMap.completeness ? parseInt(flagMap.completeness, 10) : undefined;
                const effort = flagMap.effort ? parseInt(flagMap.effort, 10) : undefined;
                const promptText = flagMap.prompt;
                const notes = flagMap.notes;
                const complexity = flagMap.complexity;
                const model = flagMap.model;
                lastSession.annotation = {
                    ...lastSession.annotation,
                    correctness: correctness !== undefined && !isNaN(correctness) ? correctness : lastSession.annotation?.correctness,
                    completeness: completeness !== undefined && !isNaN(completeness) ? completeness : lastSession.annotation?.completeness,
                    effortToIntegrate: effort !== undefined && !isNaN(effort) ? effort : lastSession.annotation?.effortToIntegrate,
                    promptText: promptText || lastSession.annotation?.promptText,
                    notes: notes || lastSession.annotation?.notes,
                    taskComplexity: complexity || lastSession.annotation?.taskComplexity,
                    llmModelName: model || lastSession.annotation?.llmModelName
                };
                storage_1.StorageManager.updateSessionSync(lastSession.id, (session) => {
                    session.annotation = lastSession.annotation;
                }, cwd);
                // Regenerate reports
                const freshSessions = await storage_1.StorageManager.loadSessions(cwd);
                const stats = analyzer_1.MetricsAnalyzer.analyze(freshSessions);
                reporter_1.ReportGenerator.generateReport(stats, freshSessions, cwd);
                console.log('\n✅ Annotations saved successfully via flags!');
                process.exit(0);
            }
            console.log(`\n================ Annotating Session ================`);
            console.log(`Commit:  ${lastSession.commitHash.substring(0, 8)} [${lastSession.branchName}]`);
            console.log(`Files:   ${lastSession.diff.filesChanged} files changed (+${lastSession.diff.totalInsertions}/-${lastSession.diff.totalDeletions})`);
            console.log(`AI Tool: ${lastSession.aiTool} (Confidence: ${(lastSession.aiToolConfidence * 100).toFixed(0)}%)`);
            console.log(`Type:    ${lastSession.changeType}`);
            const choice = await cli_1.CliHelper.askChoice('What would you like to annotate?', [
                'Add qualitative Likert ratings & Prompt details',
                'Upload manual Chat logs/prompts from file',
                'Mark this session as human-only (correct AI detection error)',
                'Exit'
            ]);
            if (choice === 1) {
                const correctness = await cli_1.CliHelper.askLikert('Rate correctness of AI generated code', '1=Totally incorrect, 5=Flawless execution');
                const completeness = await cli_1.CliHelper.askLikert('Rate completeness of changes', '1=Placeholder code/missing functions, 5=Fully complete implementation');
                const effort = await cli_1.CliHelper.askLikert('Rate implementation/integration effort', '1=Required a full rewrite, 5=Integrated with zero modifications');
                const complexity = await cli_1.CliHelper.askComplexity();
                const model = await cli_1.CliHelper.askQuestion('\nEnter the LLM model name (e.g. claude-3-5-sonnet, gpt-4o):\n> ');
                const promptText = await cli_1.CliHelper.askQuestion('\nEnter the prompt payload passed to the AI:\n> ');
                const notes = await cli_1.CliHelper.askQuestion('\nAdd qualitative notes/observations (e.g. logic hallucinations):\n> ');
                lastSession.annotation = {
                    promptText: promptText || lastSession.annotation?.promptText,
                    correctness,
                    completeness,
                    effortToIntegrate: effort,
                    notes: notes || undefined,
                    taskComplexity: complexity,
                    llmModelName: model || undefined
                };
                storage_1.StorageManager.updateSessionSync(lastSession.id, (session) => {
                    session.annotation = lastSession.annotation;
                }, cwd);
            }
            else if (choice === 2) {
                const filePath = await cli_1.CliHelper.askQuestion('\nEnter the path to the chat log file (.json or text):\n> ');
                const parsed = chat_1.ChatLogParser.parseUserFile(path.resolve(filePath));
                if (parsed) {
                    lastSession.annotation = {
                        ...lastSession.annotation,
                        promptText: parsed.promptText,
                        chatLogFile: filePath
                    };
                    storage_1.StorageManager.updateSessionSync(lastSession.id, (session) => {
                        session.annotation = lastSession.annotation;
                    }, cwd);
                    console.log('✅ Chat log details parsed and linked successfully.');
                }
                else {
                    console.log('❌ Failed to parse or locate log file.');
                }
            }
            else if (choice === 3) {
                storage_1.StorageManager.updateSessionSync(lastSession.id, (session) => {
                    session.aiTool = 'none';
                    session.aiToolConfidence = 1.0;
                }, cwd);
                console.log('✅ Updated session to human-only.');
            }
            else {
                cli_1.CliHelper.closeInterface();
                process.exit(0);
            }
            // Regenerate reports
            const freshSessions = await storage_1.StorageManager.loadSessions(cwd);
            const stats = analyzer_1.MetricsAnalyzer.analyze(freshSessions);
            reporter_1.ReportGenerator.generateReport(stats, freshSessions, cwd);
            console.log('\n✅ Annotations saved! Telemetry log updated.');
            cli_1.CliHelper.closeInterface();
            break;
        }
        case 'report': {
            const sessions = await storage_1.StorageManager.loadSessions(cwd);
            const stats = analyzer_1.MetricsAnalyzer.analyze(sessions);
            const reportFile = reporter_1.ReportGenerator.generateReport(stats, sessions, cwd);
            console.log(`✅ Telemetry report compiled: ${reportFile}`);
            break;
        }
        case 'export': {
            const csvPath = await storage_1.StorageManager.exportToCsv(cwd);
            console.log(`✅ Successfully exported telemetry dataset to CSV: ${csvPath}`);
            break;
        }
        case 'churn': {
            console.log('\n📊 Analyzing longitudinal code survival rate (git blame)...');
            const sessions = await storage_1.StorageManager.loadSessions(cwd);
            let updatedCount = 0;
            for (const s of sessions) {
                // Only run churn logic for commits that had insertions and are in git history
                if (s.diff.totalInsertions === 0 || s.aiTool === 'none') {
                    continue;
                }
                let linesSurvival = 0;
                let filesProcessed = 0;
                for (const file of s.diff.files) {
                    if (file.isBinary)
                        continue;
                    const filePath = path.join(cwd, file.path);
                    if (!fs.existsSync(filePath)) {
                        // File was deleted entirely in a later commit
                        continue;
                    }
                    try {
                        // Git blame output details who last touched every single line
                        const result = (0, child_process_1.spawnSync)('git', ['blame', '--porcelain', file.path], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
                        const blameOutput = result.status === 0 ? result.stdout : '';
                        // Count lines originating from our commitHash
                        const lines = blameOutput.split('\n');
                        let matchingLines = 0;
                        for (const line of lines) {
                            if (line.startsWith(s.commitHash)) {
                                matchingLines++;
                            }
                        }
                        linesSurvival += matchingLines;
                        filesProcessed++;
                    }
                    catch {
                        // Safe fallback if git blame fails
                    }
                }
                const survivalRate = s.diff.totalInsertions > 0
                    ? parseFloat(Math.min(1.0, linesSurvival / s.diff.totalInsertions).toFixed(2))
                    : 1.0;
                s.churn = {
                    modifiedWithin1Day: survivalRate < 0.9, // Heuristic: prompt edits usually happen quickly
                    modifiedWithin7Days: survivalRate < 0.7,
                    modifiedWithin30Days: survivalRate < 0.5,
                    linesReverted: Math.max(0, s.diff.totalInsertions - linesSurvival),
                    survivalRate
                };
                updatedCount++;
            }
            storage_1.StorageManager.saveAllSessions(sessions, cwd);
            // Regenerate reports
            const stats = analyzer_1.MetricsAnalyzer.analyze(sessions);
            reporter_1.ReportGenerator.generateReport(stats, sessions, cwd);
            console.log(`✅ Code churn statistics calculated for ${updatedCount} sessions.`);
            break;
        }
        case 'trust': {
            config_1.GlobalConfigManager.trustWorkspace(cwd);
            console.log(`✅ Trusted this workspace. Custom test commands are now allowed to run.`);
            break;
        }
        case 'untrust': {
            config_1.GlobalConfigManager.untrustWorkspace(cwd);
            console.log(`✅ Untrusted this workspace. Custom test commands are now blocked from executing.`);
            break;
        }
        case 'uninstall': {
            const success = hooks_1.HookManager.uninstallHook(cwd);
            if (success) {
                console.log('✅ Post-commit git hook removed successfully.');
            }
            else {
                console.log('ℹ️ No DevTrace-AI hook detected in this repository.');
            }
            break;
        }
        case 'status':
        default: {
            const config = config_1.ConfigManager.loadConfig(cwd);
            const jsonlPath = storage_1.StorageManager.getJsonlPath(cwd);
            const sessions = await storage_1.StorageManager.loadSessions(cwd);
            console.log('\n==== DevTrace-AI Telemetry Status ====');
            console.log(`Project Directory:  ${cwd}`);
            console.log(`Storage Directory:  ${config.storageDir}`);
            console.log(`Workspace Trust:    ${config_1.GlobalConfigManager.isWorkspaceTrusted(cwd) ? '✅ Trusted' : '❌ Untrusted'}`);
            console.log(`Git Hook Mode:      ${config.runTestsAsync ? 'Asynchronous (Background)' : 'Synchronous'}`);
            console.log(`Traced Sessions:    ${sessions.length}`);
            let hookActive = false;
            try {
                const hooksDir = hooks_1.HookManager.getHooksDirectory(cwd);
                const hookPath = path.join(hooksDir, 'post-commit');
                hookActive = fs.existsSync(hookPath) && fs.readFileSync(hookPath, 'utf8').includes('DEVTRACE-AI');
            }
            catch { }
            console.log(`Git Hook Installed: ${hookActive ? '✅ Active' : '❌ Inactive'}`);
            if (sessions.length > 0) {
                console.log(`\nLast Session Commit: ${sessions[sessions.length - 1].commitHash.substring(0, 8)}`);
            }
            console.log('\nAvailable Subcommands:');
            console.log('  init       Install hook and default config');
            console.log('  annotate   Rate and annotate the last session');
            console.log('  report     Force rebuild the DEVTRACE_LOG.md report');
            console.log('  churn      Retroactively analyze code survival rates');
            console.log('  export     Compile session data to CSV');
            console.log('  trust      Trust this workspace to run custom testCommand');
            console.log('  untrust    Untrust this workspace');
            console.log('  uninstall  Remove post-commit hook');
            break;
        }
    }
}
run().catch(err => {
    console.error(`❌ Unexpected execution error: ${err.message}`);
    process.exit(1);
});
