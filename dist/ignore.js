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
exports.IgnoreFilter = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
class IgnoreFilter {
    rules = [];
    projectDir;
    // Default lockfiles and common ignore paths
    static defaultPatterns = [
        'package-lock.json',
        'yarn.lock',
        'pnpm-lock.yaml',
        'bun.lockb',
        'node_modules/**',
        '.devtrace/**',
        '.git/**',
    ];
    constructor(projectDir = process.cwd(), customStorageDir) {
        this.projectDir = path.resolve(projectDir);
        // 1. Add defaults
        for (const pattern of IgnoreFilter.defaultPatterns) {
            this.rules.push(this.compileGlob(pattern));
        }
        if (customStorageDir) {
            this.rules.push(this.compileGlob(`${customStorageDir}/**`));
        }
        // 2. Load .devtraceignore if exists
        const ignorePath = path.join(this.projectDir, '.devtraceignore');
        if (fs.existsSync(ignorePath)) {
            try {
                const content = fs.readFileSync(ignorePath, 'utf8');
                const lines = content.split(/\r?\n/);
                for (const line of lines) {
                    const trimmed = line.trim();
                    if (trimmed && !trimmed.startsWith('#')) {
                        this.rules.push(this.compileGlob(trimmed));
                    }
                }
            }
            catch (error) {
                console.warn(`[DevTrace] Failed to load .devtraceignore: ${error.message}`);
            }
        }
    }
    /**
     * Evaluates if a file path matches ignore rules.
     */
    shouldIgnore(filepath) {
        let relativePath = filepath;
        if (path.isAbsolute(filepath)) {
            relativePath = path.relative(this.projectDir, filepath);
        }
        // Normalize path separators
        const normalized = relativePath.replace(/\\/g, '/');
        return this.rules.some(rule => rule.test(normalized));
    }
    /**
     * Compiles simple globs into regexes without external dependencies.
     */
    compileGlob(glob) {
        // Clean up pattern: remove leading/trailing slashes
        let cleaned = glob.trim().replace(/\\/g, '/');
        // If it starts with a slash, anchor it at root. Otherwise allow it anywhere in the path.
        const rootAnchored = cleaned.startsWith('/');
        if (rootAnchored) {
            cleaned = cleaned.substring(1);
        }
        // Convert wildcards
        // Escape regex special chars except * and ?
        let regexStr = cleaned
            .replace(/[.+^${}()|[\]\\]/g, '\\$&') // escape regex characters
            .replace(/\*\*/g, '@@') // temporarily label double star
            .replace(/\*/g, '[^/]*') // single star matches anything except slash
            .replace(/\?/g, '[^/]') // question mark matches single character except slash
            .replace(/@@/g, '.*'); // restore double star to match anything including slash
        // If it's a directory (ends with slash or matches a directory name), allow trailing matches
        if (cleaned.endsWith('/')) {
            regexStr = regexStr + '.*';
        }
        else {
            // If it matches a directory name (e.g. "dist"), also allow "dist/*"
            regexStr = `(?:${regexStr}|${regexStr}/.*)`;
        }
        if (rootAnchored) {
            return new RegExp(`^${regexStr}$`);
        }
        else {
            return new RegExp(`(?:^|/)${regexStr}$`);
        }
    }
}
exports.IgnoreFilter = IgnoreFilter;
