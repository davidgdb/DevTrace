import * as fs from 'fs';
import * as path from 'path';

export class IgnoreFilter {
  private rules: RegExp[] = [];
  private projectDir: string;

  // Default lockfiles and common ignore paths
  private static defaultPatterns = [
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb',
    'node_modules/**',
    '.devtrace/**',
    '.git/**',
  ];

  constructor(projectDir: string = process.cwd(), customStorageDir?: string) {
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
      } catch (error) {
        console.warn(`[DevTrace] Failed to load .devtraceignore: ${(error as Error).message}`);
      }
    }
  }

  /**
   * Evaluates if a file path matches ignore rules.
   */
  shouldIgnore(filepath: string): boolean {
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
  private compileGlob(glob: string): RegExp {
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
      .replace(/\*\*/g, '@@')               // temporarily label double star
      .replace(/\*/g, '[^/]*')             // single star matches anything except slash
      .replace(/\?/g, '[^/]')              // question mark matches single character except slash
      .replace(/@@/g, '.*');               // restore double star to match anything including slash

    // If it's a directory (ends with slash or matches a directory name), allow trailing matches
    if (cleaned.endsWith('/')) {
      regexStr = regexStr + '.*';
    } else {
      // If it matches a directory name (e.g. "dist"), also allow "dist/*"
      regexStr = `(?:${regexStr}|${regexStr}/.*)`;
    }

    if (rootAnchored) {
      return new RegExp(`^${regexStr}$`);
    } else {
      return new RegExp(`(?:^|/)${regexStr}$`);
    }
  }
}
