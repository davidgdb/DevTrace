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
exports.HookManager = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
class HookManager {
    static HOOK_START_MARKER = '### DEVTRACE-AI START ###';
    static HOOK_END_MARKER = '### DEVTRACE-AI END ###';
    static getHookScript() {
        return [
            this.HOOK_START_MARKER,
            '# DevTrace-AI automatic commit telemetry capture',
            '# Runs asynchronously in background to ensure zero commit delay',
            '(',
            '  REPO_DIR="$(git rev-parse --show-toplevel)"',
            '  cd "$REPO_DIR" || exit',
            '  # Run local compiled CLI or global npx binary depending on directory context',
            '  if [ -f "dist/index.js" ]; then',
            '    node dist/index.js post-commit',
            '  else',
            '    npx devtrace post-commit',
            '  fi',
            ') > /dev/null 2>&1 </dev/null &',
            this.HOOK_END_MARKER
        ].join('\n');
    }
    /**
     * Resolves the active hooks directory dynamically via git rev-parse.
     * Works correctly for standard repos, submodules, and git worktrees.
     */
    static getHooksDirectory(projectDir = process.cwd()) {
        const result = (0, child_process_1.spawnSync)('git', ['rev-parse', '--git-path', 'hooks'], {
            cwd: projectDir,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        });
        if (result.status !== 0 || !result.stdout.trim()) {
            throw new Error(`Directory is not a Git repository: ${projectDir}`);
        }
        return path.resolve(projectDir, result.stdout.trim());
    }
    /**
     * Installs the post-commit git hook into the target project.
     * Safe to run repeatedly (updates block if exists).
     */
    static installHook(projectDir = process.cwd()) {
        const hooksDir = this.getHooksDirectory(projectDir);
        if (!fs.existsSync(hooksDir)) {
            fs.mkdirSync(hooksDir, { recursive: true });
        }
        const hookPath = path.join(hooksDir, 'post-commit');
        let content = '';
        if (fs.existsSync(hookPath)) {
            content = fs.readFileSync(hookPath, 'utf8');
        }
        else {
            content = '#!/bin/sh\n';
        }
        // Check if marker already exists
        const startIndex = content.indexOf(this.HOOK_START_MARKER);
        const endIndex = content.indexOf(this.HOOK_END_MARKER);
        const hookCode = this.getHookScript();
        if (startIndex !== -1 && endIndex !== -1) {
            // Replace existing block
            content =
                content.substring(0, startIndex) +
                    hookCode +
                    content.substring(endIndex + this.HOOK_END_MARKER.length);
        }
        else {
            // Append block
            content = content.endsWith('\n') ? content + hookCode + '\n' : content + '\n' + hookCode + '\n';
        }
        fs.writeFileSync(hookPath, content, { encoding: 'utf8', mode: 0o755 });
        return hookPath;
    }
    /**
     * Removes only the DevTrace block from the post-commit hook.
     */
    static uninstallHook(projectDir = process.cwd()) {
        let hooksDir;
        try {
            hooksDir = this.getHooksDirectory(projectDir);
        }
        catch {
            return false; // Not a git repo or git not found
        }
        const hookPath = path.join(hooksDir, 'post-commit');
        if (!fs.existsSync(hookPath)) {
            return false;
        }
        let content = fs.readFileSync(hookPath, 'utf8');
        const startIndex = content.indexOf(this.HOOK_START_MARKER);
        const endIndex = content.indexOf(this.HOOK_END_MARKER);
        if (startIndex === -1 || endIndex === -1) {
            return false;
        }
        // Remove the block
        content =
            content.substring(0, startIndex).trim() +
                '\n' +
                content.substring(endIndex + this.HOOK_END_MARKER.length).trim();
        content = content.trim();
        if (content === '#!/bin/sh' || content === '') {
            // If file contains only our hook and standard header, clean it up entirely
            fs.unlinkSync(hookPath);
        }
        else {
            fs.writeFileSync(hookPath, content + '\n', { encoding: 'utf8', mode: 0o755 });
        }
        return true;
    }
}
exports.HookManager = HookManager;
