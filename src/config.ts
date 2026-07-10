import * as fs from 'fs';
import * as path from 'path';
import { DevTraceConfig } from './types';

export const DEFAULT_CONFIG: DevTraceConfig = {
  storageDir: '.devtrace',
  testCommand: null,
  chatLogPath: null,
  autoGitIgnore: true,
  runTestsAsync: true,
};

export class ConfigManager {
  private static configFileName = 'devtrace.config.json';

  /**
   * Load DevTrace config from the repository root.
   * If config doesn't exist, returns the default configuration.
   */
  static loadConfig(projectDir: string = process.cwd()): DevTraceConfig {
    const configPath = path.join(projectDir, this.configFileName);
    if (!fs.existsSync(configPath)) {
      return DEFAULT_CONFIG;
    }

    try {
      const content = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(content);
      return this.validateAndNormalize(parsed);
    } catch (error) {
      console.warn(`[DevTrace] Failed to parse config file: ${(error as Error).message}. Using defaults.`);
      return DEFAULT_CONFIG;
    }
  }

  /**
   * Write config to project root.
   */
  static saveConfig(config: DevTraceConfig, projectDir: string = process.cwd()): void {
    const configPath = path.join(projectDir, this.configFileName);
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    
    if (config.autoGitIgnore) {
      this.ensureGitIgnore(config.storageDir, projectDir);
    }
  }

  /**
   * Safely adds the storage directory to the local .gitignore if autoGitIgnore is enabled.
   */
  private static ensureGitIgnore(storageDir: string, projectDir: string): void {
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
    } catch (error) {
      console.error(`[DevTrace] Failed to update .gitignore: ${(error as Error).message}`);
    }
  }

  /**
   * Ensures the loaded config satisfies key types and sets fallbacks for missing fields.
   */
  private static validateAndNormalize(parsed: any): DevTraceConfig {
    return {
      storageDir: typeof parsed.storageDir === 'string' ? parsed.storageDir : DEFAULT_CONFIG.storageDir,
      testCommand: typeof parsed.testCommand === 'string' || parsed.testCommand === null ? parsed.testCommand : DEFAULT_CONFIG.testCommand,
      chatLogPath: typeof parsed.chatLogPath === 'string' || parsed.chatLogPath === null ? parsed.chatLogPath : DEFAULT_CONFIG.chatLogPath,
      autoGitIgnore: typeof parsed.autoGitIgnore === 'boolean' ? parsed.autoGitIgnore : DEFAULT_CONFIG.autoGitIgnore,
      runTestsAsync: typeof parsed.runTestsAsync === 'boolean' ? parsed.runTestsAsync : DEFAULT_CONFIG.runTestsAsync,
    };
  }
}

export interface GlobalConfig {
  trustedWorkspaces: string[];
}

export class GlobalConfigManager {
  /**
   * Resolves the directory used for global (cross-project) DevTrace state.
   * Honors DEVTRACE_HOME as an override so tests (and users who want an
   * isolated config) never touch the real ~/.devtrace.
   */
  private static getGlobalConfigDir(): string {
    if (process.env.DEVTRACE_HOME) {
      return process.env.DEVTRACE_HOME;
    }
    const homeDir = process.env.HOME || process.env.USERPROFILE || '';
    return path.join(homeDir, '.devtrace');
  }

  private static getGlobalConfigPath(): string {
    return path.join(this.getGlobalConfigDir(), 'global_config.json');
  }

  static load(): GlobalConfig {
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
    } catch {
      return { trustedWorkspaces: [] };
    }
  }

  static save(config: GlobalConfig): void {
    const filePath = this.getGlobalConfigPath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf8');
  }

  static isWorkspaceTrusted(projectDir: string = process.cwd()): boolean {
    const config = this.load();
    const resolvedPath = path.resolve(projectDir).toLowerCase();
    return config.trustedWorkspaces.some(w => path.resolve(w).toLowerCase() === resolvedPath);
  }

  static trustWorkspace(projectDir: string = process.cwd()): void {
    const config = this.load();
    const resolvedPath = path.resolve(projectDir);
    const resolvedPathLower = resolvedPath.toLowerCase();
    if (!config.trustedWorkspaces.some(w => path.resolve(w).toLowerCase() === resolvedPathLower)) {
      config.trustedWorkspaces.push(resolvedPath);
      this.save(config);
    }
  }

  static untrustWorkspace(projectDir: string = process.cwd()): void {
    const config = this.load();
    const resolvedPath = path.resolve(projectDir).toLowerCase();
    config.trustedWorkspaces = config.trustedWorkspaces.filter(w => path.resolve(w).toLowerCase() !== resolvedPath);
    this.save(config);
  }
}
