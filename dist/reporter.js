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
exports.ReportGenerator = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const config_1 = require("./config");
class ReportGenerator {
    static reportFileName = 'DEVTRACE_LOG.md';
    /**
     * Compiles data analysis into a readable markdown file in the ignored storage directory.
     */
    static generateReport(stats, sessions, projectDir = process.cwd()) {
        const config = config_1.ConfigManager.loadConfig(projectDir);
        const reportPath = path.join(projectDir, config.storageDir, this.reportFileName);
        let md = `# DevTrace-AI Empirical Interaction Log\n\n`;
        md += `## 📊 Executive Telemetry Summary\n\n`;
        md += `| Metric | Value |\n`;
        md += `| :--- | :--- |\n`;
        md += `| **Total Traced Commits** | ${stats.totalCommits} |\n`;
        md += `| **AI-Assisted Commits** | ${stats.aiCommits} (${stats.aiContributionRate}%) |\n`;
        md += `| **Human-Only Commits** | ${stats.humanCommits} (${(100 - stats.aiContributionRate).toFixed(1)}%) |\n`;
        md += `| **Avg Insertions / Commit** | +${stats.avgInsertions} |\n`;
        md += `| **Avg Deletions / Commit** | -${stats.avgDeletions} |\n`;
        md += `| **AI Code Churn/Rework Rate** | ${stats.reworkRate}% |\n\n`;
        md += `## 🛠️ Tool Comparison Metrics\n\n`;
        md += `| Tool | Commits | Avg Insertions | Avg Deletions | Test Pass Rate | Correctness | Completeness | Effort |\n`;
        md += `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n`;
        for (const tool of Object.keys(stats.byTool)) {
            const ts = stats.byTool[tool];
            if (ts.count === 0)
                continue;
            const totalTests = ts.testPasses + ts.testFailures;
            const passRate = totalTests > 0 ? `${((ts.testPasses / totalTests) * 100).toFixed(0)}%` : '—';
            const corr = ts.avgCorrectness > 0 ? `${ts.avgCorrectness}/5` : '—';
            const comp = ts.avgCompleteness > 0 ? `${ts.avgCompleteness}/5` : '—';
            const eff = ts.avgEffort > 0 ? `${ts.avgEffort}/5` : '—';
            const avgIns = (ts.insertions / ts.count).toFixed(0);
            const avgDel = (ts.deletions / ts.count).toFixed(0);
            md += `| \`${tool}\` | ${ts.count} | +${avgIns} | -${avgDel} | ${passRate} | ${corr} | ${comp} | ${eff} |\n`;
        }
        md += `\n`;
        md += `## 🏷️ Change Type Distribution\n\n`;
        md += `| Change Type | Commits | AI-Assisted | Human-Only | Avg Insertions |\n`;
        md += `| :--- | :---: | :---: | :---: | :---: |\n`;
        for (const type of Object.keys(stats.byChangeType)) {
            const cs = stats.byChangeType[type];
            if (cs.count === 0)
                continue;
            md += `| \`${type}\` | ${cs.count} | ${cs.aiCount} | ${cs.humanCount} | +${cs.avgInsertions.toFixed(0)} |\n`;
        }
        md += `\n`;
        md += `## 📅 Activity Timeline\n\n`;
        md += `| Date | Total Commits | AI Commits | Human Commits | Sparkline |\n`;
        md += `| :--- | :---: | :---: | :---: | :--- |\n`;
        const sortedDates = Object.keys(stats.timeline).sort();
        for (const date of sortedDates) {
            const day = stats.timeline[date];
            const aiBlocks = '█'.repeat(day.ai);
            const humanBlocks = '░'.repeat(day.human);
            md += `| ${date} | ${day.total} | ${day.ai} | ${day.human} | \`${aiBlocks}${humanBlocks}\` |\n`;
        }
        md += `\n`;
        md += `## 📜 Traced Sessions Log\n\n`;
        md += `| Timestamp | Branch | Tool | Change Type | Lines | Tests | Correctness | Survival |\n`;
        md += `| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |\n`;
        // Show latest 15 sessions for readability
        const recentSessions = [...sessions].reverse().slice(0, 15);
        for (const s of recentSessions) {
            const time = s.timestamp.substring(11, 16);
            const date = s.timestamp.substring(5, 10);
            const delta = `+${s.diff.totalInsertions}/-${s.diff.totalDeletions}`;
            let testStatus = '—';
            if (s.testResult) {
                testStatus = s.testResult.exitCode === 0 ? '✅ Pass' : '❌ Fail';
            }
            const correctness = s.annotation && s.annotation.correctness ? `${s.annotation.correctness}/5` : '—';
            const survival = s.churn && s.churn.survivalRate !== undefined ? `${(s.churn.survivalRate * 100).toFixed(0)}%` : '—';
            md += `| ${date} ${time} | \`${s.branchName}\` | \`${s.aiTool}\` | \`${s.changeType}\` | ${delta} | ${testStatus} | ${correctness} | ${survival} |\n`;
        }
        fs.writeFileSync(reportPath, md, 'utf8');
        return reportPath;
    }
}
exports.ReportGenerator = ReportGenerator;
