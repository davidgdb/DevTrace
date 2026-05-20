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
exports.StorageManager = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const config_1 = require("./config");
class StorageManager {
    static CURRENT_VERSION = 1;
    static getStoragePath(projectDir = process.cwd()) {
        const config = config_1.ConfigManager.loadConfig(projectDir);
        const storagePath = path.join(projectDir, config.storageDir);
        if (!fs.existsSync(storagePath)) {
            fs.mkdirSync(storagePath, { recursive: true });
        }
        return storagePath;
    }
    static getJsonlPath(projectDir = process.cwd()) {
        return path.join(this.getStoragePath(projectDir), 'sessions.jsonl');
    }
    static getCsvPath(projectDir = process.cwd()) {
        return path.join(this.getStoragePath(projectDir), 'sessions.csv');
    }
    static isProcessRunning(pid) {
        try {
            process.kill(pid, 0);
            return true;
        }
        catch (err) {
            return err.code === 'EPERM';
        }
    }
    static sleepSync(ms) {
        try {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
        }
        catch {
            const limit = Date.now() + ms;
            while (Date.now() < limit) { }
        }
    }
    /**
     * Acquires a cooperative lock on the sessions log file.
     * Resolves stale locks automatically by checking the owner's process health.
     */
    static acquireLock(projectDir) {
        const lockPath = path.join(this.getStoragePath(projectDir), 'sessions.jsonl.lock');
        const maxRetries = 100;
        let retries = 0;
        while (retries < maxRetries) {
            try {
                const fd = fs.openSync(lockPath, 'wx');
                fs.writeSync(fd, String(process.pid));
                fs.closeSync(fd);
                return;
            }
            catch (err) {
                if (err.code === 'EEXIST') {
                    // Check if lock file is stale
                    try {
                        const stats = fs.statSync(lockPath);
                        const lockContent = fs.readFileSync(lockPath, 'utf8').trim();
                        const pid = parseInt(lockContent, 10);
                        const now = Date.now();
                        const isStaleByTime = now - stats.mtimeMs > 5000;
                        if ((isNaN(pid) && isStaleByTime) || (!isNaN(pid) && !this.isProcessRunning(pid))) {
                            // Stale lock, clean it up
                            try {
                                fs.unlinkSync(lockPath);
                            }
                            catch { }
                            continue; // Retry acquisition immediately
                        }
                    }
                    catch {
                        // If we fail to read/stat, treat as normal contention and wait
                    }
                    retries++;
                    this.sleepSync(100);
                }
                else {
                    throw err;
                }
            }
        }
        throw new Error(`Timeout acquiring database lock on: ${lockPath}`);
    }
    /**
     * Releases the cooperative lock.
     */
    static releaseLock(projectDir) {
        const lockPath = path.join(this.getStoragePath(projectDir), 'sessions.jsonl.lock');
        try {
            if (fs.existsSync(lockPath)) {
                fs.unlinkSync(lockPath);
            }
        }
        catch { }
    }
    /**
     * Appends a session object to the JSONL log file.
     */
    static appendSession(session, projectDir = process.cwd()) {
        this.acquireLock(projectDir);
        try {
            const jsonlPath = this.getJsonlPath(projectDir);
            session.version = this.CURRENT_VERSION;
            const line = JSON.stringify(session) + '\n';
            fs.appendFileSync(jsonlPath, line, 'utf8');
        }
        finally {
            this.releaseLock(projectDir);
        }
    }
    /**
     * Synchronously loads all sessions.
     */
    static loadSessionsSync(projectDir = process.cwd()) {
        const jsonlPath = this.getJsonlPath(projectDir);
        if (!fs.existsSync(jsonlPath)) {
            return [];
        }
        const sessions = [];
        try {
            const content = fs.readFileSync(jsonlPath, 'utf8');
            const lines = content.split('\n');
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed)
                    continue;
                try {
                    const session = JSON.parse(trimmed);
                    sessions.push(this.migrateSession(session));
                }
                catch (error) {
                    console.warn(`[DevTrace] Skipped corrupt log line: ${error.message}`);
                }
            }
        }
        catch (err) {
            console.warn(`[DevTrace] Failed to read sessions synchronously: ${err.message}`);
        }
        return sessions;
    }
    /**
     * Loads all sessions asynchronously (uses synchronous load under lock internally).
     */
    static async loadSessions(projectDir = process.cwd()) {
        this.acquireLock(projectDir);
        try {
            return this.loadSessionsSync(projectDir);
        }
        finally {
            this.releaseLock(projectDir);
        }
    }
    /**
     * Overwrite all sessions under lock.
     */
    static saveAllSessions(sessions, projectDir = process.cwd()) {
        this.acquireLock(projectDir);
        try {
            const jsonlPath = this.getJsonlPath(projectDir);
            const tempPath = `${jsonlPath}.tmp`;
            const lines = sessions.map(s => {
                s.version = this.CURRENT_VERSION;
                return JSON.stringify(s);
            }).join('\n') + '\n';
            fs.writeFileSync(tempPath, lines, 'utf8');
            fs.renameSync(tempPath, jsonlPath);
        }
        finally {
            this.releaseLock(projectDir);
        }
    }
    /**
     * Transactionally updates a single session by ID under lock.
     * Prevents overwrite race conditions during long-running tasks.
     */
    static updateSessionSync(id, updater, projectDir = process.cwd()) {
        this.acquireLock(projectDir);
        try {
            const sessions = this.loadSessionsSync(projectDir);
            const index = sessions.findIndex(s => s.id === id);
            if (index !== -1) {
                updater(sessions[index]);
                const jsonlPath = this.getJsonlPath(projectDir);
                const tempPath = `${jsonlPath}.tmp`;
                const lines = sessions.map(s => {
                    s.version = this.CURRENT_VERSION;
                    return JSON.stringify(s);
                }).join('\n') + '\n';
                fs.writeFileSync(tempPath, lines, 'utf8');
                fs.renameSync(tempPath, jsonlPath);
            }
        }
        finally {
            this.releaseLock(projectDir);
        }
    }
    /**
     * Exports the session logs into a standard format CSV loadable in R/Python.
     * Sanitizes potential CSV Injection triggers (=, +, -, @) to secure formula execution.
     */
    static async exportToCsv(projectDir = process.cwd()) {
        const sessions = await this.loadSessions(projectDir);
        const csvPath = this.getCsvPath(projectDir);
        const headers = [
            'id',
            'timestamp',
            'commitHash',
            'parentCommitHash',
            'captureMode',
            'aiTool',
            'aiToolConfidence',
            'branchName',
            'filesChanged',
            'totalInsertions',
            'totalDeletions',
            'netLines',
            'changeType',
            'changeTypeConfidence',
            'testsPassed',
            'testsFailed',
            'correctness',
            'completeness',
            'effortToIntegrate',
            'promptText',
            'survivalRate',
            'taskComplexity',
            'llmModelName',
            'notes'
        ];
        const rows = [headers.join(',')];
        for (const s of sessions) {
            const escape = (val, isString = false) => {
                if (val === null || val === undefined)
                    return '';
                let str = String(val);
                // Escape CSV Injection triggers (=, +, -, @) only for strings to avoid breaking negative numbers
                if (isString && /^[=\+\-@]/.test(str)) {
                    str = `'` + str;
                }
                str = str.replace(/"/g, '""');
                return str.includes(',') || str.includes('"') || str.includes('\n') ? `"${str}"` : str;
            };
            const testResult = s.testResult;
            const annotation = s.annotation;
            const churn = s.churn;
            const row = [
                [s.id, false],
                [s.timestamp, false],
                [s.commitHash, false],
                [s.parentCommitHash, false],
                [s.captureMode, false],
                [s.aiTool, false],
                [s.aiToolConfidence, false],
                [s.branchName, false],
                [s.diff.filesChanged, false],
                [s.diff.totalInsertions, false],
                [s.diff.totalDeletions, false],
                [s.diff.netLines, false],
                [s.changeType, false],
                [s.changeTypeConfidence, false],
                [testResult ? testResult.passed : '', false],
                [testResult ? testResult.failed : '', false],
                [annotation && annotation.correctness ? annotation.correctness : '', false],
                [annotation && annotation.completeness ? annotation.completeness : '', false],
                [annotation && annotation.effortToIntegrate ? annotation.effortToIntegrate : '', false],
                [annotation && annotation.promptText ? annotation.promptText : '', true],
                [churn && churn.survivalRate !== undefined ? churn.survivalRate : '', false],
                [annotation && annotation.taskComplexity ? annotation.taskComplexity : '', false],
                [annotation && annotation.llmModelName ? annotation.llmModelName : '', true],
                [annotation && annotation.notes ? annotation.notes : '', true]
            ];
            rows.push(row.map(([val, isStr]) => escape(val, isStr)).join(','));
        }
        fs.writeFileSync(csvPath, rows.join('\n') + '\n', 'utf8');
        return csvPath;
    }
    /**
     * Migrate older schemas to ensure properties exist.
     */
    static migrateSession(session) {
        if (!session.version || session.version < 1) {
            if (!session.diff) {
                session.diff = { filesChanged: 0, totalInsertions: 0, totalDeletions: 0, netLines: 0, files: [] };
            }
            if (!session.changeType)
                session.changeType = 'unknown';
            if (!session.changeTypeConfidence)
                session.changeTypeConfidence = 0.0;
            if (session.testResult === undefined)
                session.testResult = null;
        }
        return session;
    }
}
exports.StorageManager = StorageManager;
