import * as fs from 'fs';
import * as path from 'path';

export class HookManager {
  private static HOOK_START_MARKER = '### DEVTRACE-AI START ###';
  private static HOOK_END_MARKER = '### DEVTRACE-AI END ###';

  private static getHookScript(): string {
    return [
      this.HOOK_START_MARKER,
      '# DevTrace-AI automatic commit telemetry capture',
      '# Runs asynchronously in background to ensure zero commit delay',
      '(',
      '  REPO_DIR="$(git rev-parse --show-toplevel)"',
      '  cd "$REPO_DIR" || exit',
      '  # Run the background commit processor',
      '  npx devtrace post-commit > /dev/null 2>&1',
      ') &',
      this.HOOK_END_MARKER
    ].join('\n');
  }

  /**
   * Installs the post-commit git hook into the target project.
   * Safe to run repeatedly (updates block if exists).
   */
  static installHook(projectDir: string = process.cwd()): string {
    const gitDir = path.join(projectDir, '.git');
    if (!fs.existsSync(gitDir)) {
      throw new Error(`Directory is not a Git repository: ${projectDir}`);
    }

    const hooksDir = path.join(gitDir, 'hooks');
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
    const hookPath = path.join(projectDir, '.git', 'hooks', 'post-commit');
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
