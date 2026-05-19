"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MetricsAnalyzer = void 0;
class MetricsAnalyzer {
    static analyze(sessions) {
        const stats = {
            totalCommits: sessions.length,
            aiCommits: 0,
            humanCommits: 0,
            aiContributionRate: 0,
            avgInsertions: 0,
            avgDeletions: 0,
            reworkRate: 0,
            byTool: {},
            byChangeType: {},
            timeline: {}
        };
        // Initialize tools
        const tools = ['claude-code', 'gemini-cli', 'cursor', 'copilot', 'ollama', 'other', 'none'];
        for (const tool of tools) {
            stats.byTool[tool] = {
                count: 0,
                insertions: 0,
                deletions: 0,
                testPasses: 0,
                testFailures: 0,
                avgCorrectness: 0,
                avgCompleteness: 0,
                avgEffort: 0
            };
        }
        // Initialize types
        const types = ['feature', 'bugfix', 'refactor', 'test', 'docs', 'config', 'style', 'unknown'];
        for (const type of types) {
            stats.byChangeType[type] = {
                count: 0,
                aiCount: 0,
                humanCount: 0,
                avgInsertions: 0
            };
        }
        let grandInsertions = 0;
        let grandDeletions = 0;
        let totalReworkInsertions = 0;
        let totalReworkDeletions = 0;
        for (const s of sessions) {
            const isAI = s.aiTool !== 'none';
            if (isAI)
                stats.aiCommits++;
            else
                stats.humanCommits++;
            grandInsertions += s.diff.totalInsertions;
            grandDeletions += s.diff.totalDeletions;
            // Group by tool
            const toolStats = stats.byTool[s.aiTool];
            toolStats.count++;
            toolStats.insertions += s.diff.totalInsertions;
            toolStats.deletions += s.diff.totalDeletions;
            if (s.testResult) {
                if (s.testResult.exitCode === 0)
                    toolStats.testPasses++;
                else
                    toolStats.testFailures++;
            }
            if (s.annotation) {
                if (s.annotation.correctness)
                    toolStats.avgCorrectness += s.annotation.correctness;
                if (s.annotation.completeness)
                    toolStats.avgCompleteness += s.annotation.completeness;
                if (s.annotation.effortToIntegrate)
                    toolStats.avgEffort += s.annotation.effortToIntegrate;
            }
            // Group by change type
            const typeStats = stats.byChangeType[s.changeType];
            typeStats.count++;
            typeStats.avgInsertions += s.diff.totalInsertions;
            if (isAI)
                typeStats.aiCount++;
            else
                typeStats.humanCount++;
            // Timeline aggregation (YYYY-MM-DD)
            const dateStr = s.timestamp.substring(0, 10);
            if (!stats.timeline[dateStr]) {
                stats.timeline[dateStr] = { total: 0, ai: 0, human: 0 };
            }
            stats.timeline[dateStr].total++;
            if (isAI)
                stats.timeline[dateStr].ai++;
            else
                stats.timeline[dateStr].human++;
            // Rework tracking aggregation
            if (s.churn) {
                totalReworkDeletions += s.churn.linesReverted;
                totalReworkInsertions += s.diff.totalInsertions;
            }
        }
        // Compute averages
        if (stats.totalCommits > 0) {
            stats.aiContributionRate = parseFloat(((stats.aiCommits / stats.totalCommits) * 100).toFixed(1));
            stats.avgInsertions = parseFloat((grandInsertions / stats.totalCommits).toFixed(1));
            stats.avgDeletions = parseFloat((grandDeletions / stats.totalCommits).toFixed(1));
        }
        if (totalReworkInsertions > 0) {
            stats.reworkRate = parseFloat(((totalReworkDeletions / totalReworkInsertions) * 100).toFixed(1));
        }
        // Normalize tool averages
        for (const tool of tools) {
            const toolStats = stats.byTool[tool];
            const count = toolStats.count;
            if (count > 0) {
                toolStats.avgCorrectness = parseFloat((toolStats.avgCorrectness / count).toFixed(1));
                toolStats.avgCompleteness = parseFloat((toolStats.avgCompleteness / count).toFixed(1));
                toolStats.avgEffort = parseFloat((toolStats.avgEffort / count).toFixed(1));
            }
        }
        // Normalize change type averages
        for (const type of types) {
            const typeStats = stats.byChangeType[type];
            if (typeStats.count > 0) {
                typeStats.avgInsertions = parseFloat((typeStats.avgInsertions / typeStats.count).toFixed(1));
            }
        }
        return stats;
    }
}
exports.MetricsAnalyzer = MetricsAnalyzer;
