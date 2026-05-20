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
exports.GitTracker = void 0;
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
class GitTracker {
    static runGitCommand(args, cwd = process.cwd()) {
        try {
            const result = (0, child_process_1.spawnSync)('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            if (result.error) {
                throw result.error;
            }
            if (result.status !== 0) {
                throw new Error(`Exit code ${result.status}: ${result.stderr.trim()}`);
            }
            return result.stdout.trim();
        }
        catch (error) {
            throw new Error(`Git command failed: git ${args.join(' ')}. Error: ${error.message}`);
        }
    }
    /**
     * Resolves the top-level repository root directory.
     * Falls back to cwd if not inside a git repository.
     */
    static getRepositoryRoot(cwd = process.cwd()) {
        try {
            return this.runGitCommand(['rev-parse', '--show-toplevel'], cwd);
        }
        catch {
            return cwd;
        }
    }
    /**
     * Resolves empty tree hash dynamically using `git hash-object --stdin`.
     * Works on both SHA-1 and SHA-256 repositories and is fully cross-platform.
     */
    static getEmptyTreeHash(cwd = process.cwd()) {
        try {
            const result = (0, child_process_1.spawnSync)('git', ['hash-object', '-t', 'tree', '--stdin'], {
                cwd,
                encoding: 'utf8',
                input: '',
                stdio: ['pipe', 'pipe', 'pipe']
            });
            if (result.status === 0 && result.stdout) {
                return result.stdout.trim();
            }
            throw new Error(result.stderr);
        }
        catch {
            // Standard fallback for SHA-1
            return '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
        }
    }
    /**
     * Checks if the commit is a merge commit (has more than one parent).
     */
    static isMergeCommit(commitHash, cwd = process.cwd()) {
        try {
            const parentLine = this.runGitCommand(['rev-list', '--parents', '-n', '1', commitHash], cwd);
            const commits = parentLine.split(/\s+/);
            return commits.length > 2;
        }
        catch {
            return false;
        }
    }
    /**
     * Resolves a reference (e.g. "HEAD", "HEAD~1") to a commit hash.
     * Returns null if reference cannot be resolved.
     */
    static resolveRef(ref, cwd = process.cwd()) {
        try {
            return this.runGitCommand(['rev-parse', '--verify', ref], cwd);
        }
        catch {
            return null;
        }
    }
    /**
     * Resolves a commit reference to its tree hash.
     */
    static getTreeHash(ref, cwd = process.cwd()) {
        try {
            return this.runGitCommand(['rev-parse', `${ref}^{tree}`], cwd);
        }
        catch {
            return this.getEmptyTreeHash(cwd);
        }
    }
    /**
     * Returns the current branch name.
     */
    static getCurrentBranch(cwd = process.cwd()) {
        try {
            return this.runGitCommand(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
        }
        catch {
            return 'detached';
        }
    }
    /**
     * Retrieves metadata of a commit (author, timestamp, commit message).
     */
    static getCommitMetadata(commitHash, cwd = process.cwd()) {
        try {
            const raw = this.runGitCommand(['show', '-s', '--format=%an|%aI|%B', commitHash], cwd);
            const parts = raw.split('|');
            const author = parts[0] || 'Unknown';
            const timestamp = parts[1] || new Date().toISOString();
            const message = parts.slice(2).join('|');
            return { author, timestamp, message };
        }
        catch {
            return { author: 'Unknown', timestamp: new Date().toISOString(), message: '' };
        }
    }
    /**
     * Compares two tree/commit hashes and returns a structured DiffMetrics layout.
     */
    static getDiff(beforeRef, afterRef, cwd = process.cwd()) {
        const emptyTree = this.getEmptyTreeHash(cwd);
        const before = beforeRef || emptyTree;
        const after = afterRef;
        try {
            const numstatRaw = this.runGitCommand(['diff-tree', '-r', '--no-commit-id', '--numstat', before, after], cwd);
            const fileMetrics = new Map();
            if (numstatRaw) {
                const lines = numstatRaw.split('\n');
                for (const line of lines) {
                    const parts = line.trim().split(/\s+/);
                    if (parts.length < 3)
                        continue;
                    const insRaw = parts[0];
                    const delRaw = parts[1];
                    const filepath = parts.slice(2).join(' ');
                    const isBinary = insRaw === '-' || delRaw === '-';
                    const insertions = isBinary ? 0 : parseInt(insRaw, 10);
                    const deletions = isBinary ? 0 : parseInt(delRaw, 10);
                    fileMetrics.set(filepath, { insertions, deletions, isBinary });
                }
            }
            const files = [];
            let totalInsertions = 0;
            let totalDeletions = 0;
            for (const [filepath, metrics] of fileMetrics.entries()) {
                const ext = path.extname(filepath).toLowerCase().replace(/^\./, '');
                files.push({
                    path: filepath,
                    insertions: metrics.insertions,
                    deletions: metrics.deletions,
                    isBinary: metrics.isBinary,
                    language: ext || null
                });
                totalInsertions += metrics.insertions;
                totalDeletions += metrics.deletions;
            }
            return {
                filesChanged: files.length,
                totalInsertions,
                totalDeletions,
                netLines: totalInsertions - totalDeletions,
                files
            };
        }
        catch (error) {
            console.error(`[DevTrace] Diff calculation error: ${error.message}`);
            return {
                filesChanged: 0,
                totalInsertions: 0,
                totalDeletions: 0,
                netLines: 0,
                files: []
            };
        }
    }
}
exports.GitTracker = GitTracker;
