import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigManager } from './config';
import { TestResult } from './types';

export class TestRunner {
  /**
   * Auto-detects the test runner and command based on project files.
   */
  static detectTestCommand(projectDir: string = process.cwd()): string | null {
    // 1. package.json check
    const packageJsonPath = path.join(projectDir, 'package.json');
    if (fs.existsSync(packageJsonPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        if (pkg.scripts && pkg.scripts.test) {
          return 'npm test';
        }
      } catch {
        // Ignore JSON parse errors
      }
    }

    // 2. Cargo.toml (Rust)
    if (fs.existsSync(path.join(projectDir, 'Cargo.toml'))) {
      return 'cargo test';
    }

    // 3. python check
    if (
      fs.existsSync(path.join(projectDir, 'pytest.ini')) ||
      fs.existsSync(path.join(projectDir, 'conftest.py'))
    ) {
      return 'pytest';
    }

    return null;
  }

  /**
   * Runs the test suite synchronously, measures duration, and parses the console outputs.
   */
  static runTests(projectDir: string = process.cwd()): TestResult | null {
    const config = ConfigManager.loadConfig(projectDir);
    const command = config.testCommand || this.detectTestCommand(projectDir);

    if (!command) {
      return null;
    }

    const start = Date.now();
    let exitCode = 0;
    let raw = '';

    try {
      raw = execSync(command, { cwd: projectDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error: any) {
      exitCode = error.status !== undefined ? error.status : 1;
      raw = (error.stdout || '') + '\n' + (error.stderr || '');
    }

    const duration = Date.now() - start;
    const { passed, failed, skipped } = this.parseTestOutput(raw);

    // Truncate raw logs to first 1000 characters to keep database light
    const rawTruncated = raw.length > 1000 ? raw.substring(0, 997) + '...' : raw;

    return {
      command,
      exitCode,
      passed,
      failed,
      skipped,
      duration,
      raw: rawTruncated
    };
  }

  /**
   * Regex heuristics for parsing test runner outputs.
   */
  private static parseTestOutput(output: string): { passed: number; failed: number; skipped: number } {
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    // Standard pattern matching for Jest / Vitest / Playwright / Mocha
    // e.g. "Tests:       12 passed, 12 total"
    const jestTestsRegex = /Tests:\s+(?=(?:\d+\s*failed|\d+\s*passed|\d+\s*skipped))(?:(\d+)\s*failed)?\s*,?\s*(?:(\d+)\s*passed)?\s*,?\s*(?:(\d+)\s*skipped)?/;
    const jestMatch = output.match(jestTestsRegex);
    if (jestMatch) {
      failed = parseInt(jestMatch[1] || '0', 10);
      passed = parseInt(jestMatch[2] || '0', 10);
      skipped = parseInt(jestMatch[3] || '0', 10);
      return { passed, failed, skipped };
    }

    // Pytest output: "2 passed, 1 warning in 0.12s" or "1 failed, 2 passed in 1.2s"
    const pytestRegex = /(?=(?:\d+\s*failed|\d+\s*passed|\d+\s*skipped))(?:(\d+)\s*failed)?\s*,?\s*(?:(\d+)\s*passed)?\s*,?\s*(?:(\d+)\s*skipped)?\s*in\s*\d+\.\d+s/;
    const pytestMatch = output.match(pytestRegex);
    if (pytestMatch) {
      failed = parseInt(pytestMatch[1] || '0', 10);
      passed = parseInt(pytestMatch[2] || '0', 10);
      skipped = parseInt(pytestMatch[3] || '0', 10);
      return { passed, failed, skipped };
    }

    // Cargo output: "test result: ok. 4 passed; 0 failed; 0 ignored;"
    const cargoRegex = /test result:.*(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored/;
    const cargoMatch = output.match(cargoRegex);
    if (cargoMatch) {
      passed = parseInt(cargoMatch[1] || '0', 10);
      failed = parseInt(cargoMatch[2] || '0', 10);
      skipped = parseInt(cargoMatch[3] || '0', 10);
      return { passed, failed, skipped };
    }

    // Fallback simple scanner
    // Check if exitCode alone suggests success/failure
    return { passed, failed, skipped };
  }
}
