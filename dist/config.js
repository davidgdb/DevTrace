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
exports.GlobalConfigManager = exports.ConfigManager = exports.DEFAULT_CONFIG = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
exports.DEFAULT_CONFIG = {
    storageDir: '.devtrace',
    testCommand: null,
    chatLogPath: null,
    autoGitIgnore: true,
    runTestsAsync: true,
};
class ConfigManager {
    static configFileName = 'devtrace.config.json';
    /**
     * Load DevTrace config from the repository root.
     * If config doesn't exist, returns the default configuration.
     */
    static loadConfig(projectDir = process.cwd()) {
        const configPath = path.join(projectDir, this.configFileName);
        if (!fs.existsSync(configPath)) {
            return exports.DEFAULT_CONFIG;
        }
        try {
            const content = fs.readFileSync(configPath, 'utf8');
            const parsed = JSON.parse(content);
            return this.validateAndNormalize(parsed);
        }
        catch (error) {
            console.warn(`[DevTrace] Failed to parse config file: ${error.message}. Using defaults.`);
            return exports.DEFAULT_CONFIG;
        }
    }
    /**
     * Write config to project root.
     */
    static saveConfig(config, projectDir = process.cwd()) {
        const configPath = path.join(projectDir, this.configFileName);
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
        if (config.autoGitIgnore) {
            this.ensureGitIgnore(config.storageDir, projectDir);
        }
    }
    /**
     * Safely adds the storage directory to the local .gitignore if autoGitIgnore is enabled.
     */
    static ensureGitIgnore(storageDir, projectDir) {
        const gitignorePath = path.join(projectDir, '.gitignore');
        try {
            let content = '';
            if (fs.existsSync(gitignorePath)) {
                content = fs.readFileSync(gitignorePath, 'utf8');
            }
            // Check if already in gitignore
            const lines = content.split(/\r?\n/);
            const isIgnored = lines.some(line => line.trim() === storageDir || line.trim() === `${storageDir}/`);
            if (!isIgnored) {
                const separator = content.endsWith('\n') || content === '' ? '' : '\n';
                fs.appendFileSync(gitignorePath, `${separator}# DevTrace dataset directory\n${storageDir}/\n`, 'utf8');
            }
        }
        catch (error) {
            console.error(`[DevTrace] Failed to update .gitignore: ${error.message}`);
        }
    }
    /**
     * Ensures the loaded config satisfies key types and sets fallbacks for missing fields.
     */
    static validateAndNormalize(parsed) {
        return {
            storageDir: typeof parsed.storageDir === 'string' ? parsed.storageDir : exports.DEFAULT_CONFIG.storageDir,
            testCommand: typeof parsed.testCommand === 'string' || parsed.testCommand === null ? parsed.testCommand : exports.DEFAULT_CONFIG.testCommand,
            chatLogPath: typeof parsed.chatLogPath === 'string' || parsed.chatLogPath === null ? parsed.chatLogPath : exports.DEFAULT_CONFIG.chatLogPath,
            autoGitIgnore: typeof parsed.autoGitIgnore === 'boolean' ? parsed.autoGitIgnore : exports.DEFAULT_CONFIG.autoGitIgnore,
            runTestsAsync: typeof parsed.runTestsAsync === 'boolean' ? parsed.runTestsAsync : exports.DEFAULT_CONFIG.runTestsAsync,
        };
    }
}
exports.ConfigManager = ConfigManager;
class GlobalConfigManager {
    static getGlobalConfigPath() {
        const homeDir = process.env.HOME || process.env.USERPROFILE || '';
        return path.join(homeDir, '.devtrace', 'global_config.json');
    }
    static load() {
        const filePath = this.getGlobalConfigPath();
        if (!fs.existsSync(filePath)) {
            return { trustedWorkspaces: [] };
        }
        try {
            const content = fs.readFileSync(filePath, 'utf8');
            const parsed = JSON.parse(content);
            return {
                trustedWorkspaces: Array.isArray(parsed.trustedWorkspaces) ? parsed.trustedWorkspaces : []
            };
        }
        catch {
            return { trustedWorkspaces: [] };
        }
    }
    static save(config) {
        const filePath = this.getGlobalConfigPath();
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf8');
    }
    static isWorkspaceTrusted(projectDir = process.cwd()) {
        const config = this.load();
        const resolvedPath = path.resolve(projectDir).toLowerCase();
        return config.trustedWorkspaces.some(w => path.resolve(w).toLowerCase() === resolvedPath);
    }
    static trustWorkspace(projectDir = process.cwd()) {
        const config = this.load();
        const resolvedPath = path.resolve(projectDir);
        const resolvedPathLower = resolvedPath.toLowerCase();
        if (!config.trustedWorkspaces.some(w => path.resolve(w).toLowerCase() === resolvedPathLower)) {
            config.trustedWorkspaces.push(resolvedPath);
            this.save(config);
        }
    }
    static untrustWorkspace(projectDir = process.cwd()) {
        const config = this.load();
        const resolvedPath = path.resolve(projectDir).toLowerCase();
        config.trustedWorkspaces = config.trustedWorkspaces.filter(w => path.resolve(w).toLowerCase() !== resolvedPath);
        this.save(config);
    }
}
exports.GlobalConfigManager = GlobalConfigManager;
