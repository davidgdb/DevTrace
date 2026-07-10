import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';

export class HookManager {
  private static HOOK_START_MARKER = '### DEVTRACE-AI START ###';
  private static HOOK_END_MARKER = '### DEVTRACE-AI END ###';

  /**
   * Resolves an absolute invocation path for the currently-running DevTrace
   * CLI (node binary + absolute script path). Baking this into the hook at
   * install time avoids a per-commit `npx` resolution, which hits the
   * network/registry and silently fails in GUI git clients without a
   * PATH-aware shell.
   */
  private static resolveInvocation(): { execPath: string; scriptPath: string } {
    const execPath = process.execPath;
    const scriptPath = path.resolve(require.main?.filename ?? process.argv[1]);
    return { execPath, scriptPath };
  }

  private static getHookScript(): string {
    const { execPath, scriptPath } = this.resolveInvocation();
    return [
      this.HOOK_START_MARKER,
      '# DevTrace-AI automatic commit telemetry capture',
      '# Runs asynchronously in background to ensure zero commit delay',
      '# Invocation path is resolved to an absolute path at install time so',
      '# this hook never has to shell out to npx (no network/registry hit,',
      '# works in GUI git clients without PATH hacks).',
      '(',
      '  REPO_DIR="$(git rev-parse --show-toplevel)"',
      '  cd "$REPO_DIR" || exit',
      '  mkdir -p .devtrace',
      `  if [ -x "${scriptPath}" ] || [ -f "${scriptPath}" ]; then`,
      `    "${execPath}" "${scriptPath}" post-commit >/dev/null 2>>.devtrace/hook.log`,
      '  elif [ -f "dist/index.js" ]; then',
      '    node dist/index.js post-commit >/dev/null 2>>.devtrace/hook.log',
      '  else',
      '    npx devtrace post-commit >/dev/null 2>>.devtrace/hook.log',
      '  fi',
      ') </dev/null &',
      this.HOOK_END_MARKER
    ].join('\n');
  }

  /**
   * Resolves the active hooks directory dynamically via git rev-parse.
   * Works correctly for standard repos, submodules, and git worktrees.
   */
  static getHooksDirectory(projectDir: string = process.cwd()): string {
    const result = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], {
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
  static installHook(projectDir: string = process.cwd()): string {
    const hooksDir = this.getHooksDirectory(projectDir);
    if (!fs.existsSync(hooksDir)) {
      fs.mkdirSync(hooksDir, { recursive: true });
    }

    const hookPath = path.join(hooksDir, 'post-commit');
    let content = '';

    if (fs.existsSync(hookPath)) {
      content = fs.readFileSync(hookPath, 'utf8');
    } else {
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
    } else {
      // Append block
      content = content.endsWith('\n') ? content + hookCode + '\n' : content + '\n' + hookCode + '\n';
    }

    fs.writeFileSync(hookPath, content, { encoding: 'utf8', mode: 0o755 });
    return hookPath;
  }

  /**
   * Removes only the DevTrace block from the post-commit hook.
   */
  static uninstallHook(projectDir: string = process.cwd()): boolean {
    let hooksDir: string;
    try {
      hooksDir = this.getHooksDirectory(projectDir);
    } catch {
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
    } else {
      fs.writeFileSync(hookPath, content + '\n', { encoding: 'utf8', mode: 0o755 });
    }

    return true;
  }
}
