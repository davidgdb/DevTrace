import * as fs from 'fs';
import * as path from 'path';
import { ConfigManager } from './config';
import { Survival30d, TraceSession } from './types';

/**
 * CSV cell for windowed 30-day survival: a bare ratio when measured, or one of the honest
 * non-numeric labels otherwise — never a fabricated 0/false for "window still open".
 */
function formatSurvival30d(survival30d: Survival30d | undefined): string {
  if (!survival30d) return '';
  if (survival30d.status === 'measured') return survival30d.rate.toFixed(4);
  return survival30d.status; // 'window-open' | 'unknown'
}

export class StorageManager {
  private static CURRENT_VERSION = 1;

  private static getStoragePath(projectDir: string = process.cwd()): string {
    const config = ConfigManager.loadConfig(projectDir);
    const storagePath = path.join(projectDir, config.storageDir);
    if (!fs.existsSync(storagePath)) {
      fs.mkdirSync(storagePath, { recursive: true });
    }
    return storagePath;
  }

  static getJsonlPath(projectDir: string = process.cwd()): string {
    return path.join(this.getStoragePath(projectDir), 'sessions.jsonl');
  }

  static getCsvPath(projectDir: string = process.cwd()): string {
    return path.join(this.getStoragePath(projectDir), 'sessions.csv');
  }

  private static isProcessRunning(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err: any) {
      return err.code === 'EPERM';
    }
  }

  private static sleepSync(ms: number): void {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch {
      const limit = Date.now() + ms;
      while (Date.now() < limit) {}
    }
  }

  /**
   * Acquires a cooperative lock on the sessions log file.
   * Resolves stale locks automatically by checking the owner's process health.
   */
  private static acquireLock(projectDir: string): void {
    const lockPath = path.join(this.getStoragePath(projectDir), 'sessions.jsonl.lock');
    const maxRetries = 100;
    let retries = 0;
    while (retries < maxRetries) {
      try {
        const fd = fs.openSync(lockPath, 'wx');
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        return;
      } catch (err: any) {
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
              } catch {}
              continue; // Retry acquisition immediately
            }
          } catch {
            // If we fail to read/stat, treat as normal contention and wait
          }
          retries++;
          this.sleepSync(100);
        } else {
          throw err;
        }
      }
    }
    throw new Error(`Timeout acquiring database lock on: ${lockPath}`);
  }

  /**
   * Releases the cooperative lock.
   */
  private static releaseLock(projectDir: string): void {
    const lockPath = path.join(this.getStoragePath(projectDir), 'sessions.jsonl.lock');
    try {
      if (fs.existsSync(lockPath)) {
        fs.unlinkSync(lockPath);
      }
    } catch {}
  }

  /**
   * Appends a session object to the JSONL log file.
   */
  static appendSession(session: TraceSession, projectDir: string = process.cwd()): void {
    this.acquireLock(projectDir);
    try {
      const jsonlPath = this.getJsonlPath(projectDir);
      session.version = this.CURRENT_VERSION;
      const line = JSON.stringify(session) + '\n';
      fs.appendFileSync(jsonlPath, line, 'utf8');
    } finally {
      this.releaseLock(projectDir);
    }
  }

  /**
   * Synchronously loads all sessions.
   */
  static loadSessionsSync(projectDir: string = process.cwd()): TraceSession[] {
    const jsonlPath = this.getJsonlPath(projectDir);
    if (!fs.existsSync(jsonlPath)) {
      return [];
    }

    const sessions: TraceSession[] = [];
    try {
      const content = fs.readFileSync(jsonlPath, 'utf8');
      const lines = content.split('\n');

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const session = JSON.parse(trimmed) as TraceSession;
          sessions.push(this.migrateSession(session));
        } catch (error) {
          console.warn(`[DevTrace] Skipped corrupt log line: ${(error as Error).message}`);
        }
      }
    } catch (err) {
      console.warn(`[DevTrace] Failed to read sessions synchronously: ${(err as Error).message}`);
    }
    return sessions;
  }

  /**
   * Loads all sessions asynchronously (uses synchronous load under lock internally).
   */
  static async loadSessions(projectDir: string = process.cwd()): Promise<TraceSession[]> {
    this.acquireLock(projectDir);
    try {
      return this.loadSessionsSync(projectDir);
    } finally {
      this.releaseLock(projectDir);
    }
  }

  /**
   * Overwrite all sessions under lock.
   */
  static saveAllSessions(sessions: TraceSession[], projectDir: string = process.cwd()): void {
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
    } finally {
      this.releaseLock(projectDir);
    }
  }

  /**
   * Transactionally updates a single session by ID under lock.
   * Prevents overwrite race conditions during long-running tasks.
   */
  static updateSessionSync(
    id: string,
    updater: (session: TraceSession) => void,
    projectDir: string = process.cwd()
  ): void {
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
    } finally {
      this.releaseLock(projectDir);
    }
  }

  /**
   * Exports the session logs into a standard format CSV loadable in R/Python.
   * Sanitizes potential CSV Injection triggers (=, +, -, @) to secure formula execution.
   */
  static async exportToCsv(projectDir: string = process.cwd()): Promise<string> {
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
      'survival30d',
      'taskComplexity',
      'llmModelName',
      'notes'
    ];

    const rows = [headers.join(',')];

    for (const s of sessions) {
      const escape = (val: any, isString = false) => {
        if (val === null || val === undefined) return '';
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

      const row: [any, boolean][] = [
        [s.id, false],
        [s.timestamp, false],
        [s.commitHash, false],
        [s.parentCommitHash, false],
        [s.captureMode, false],
        [s.aiTool, true],
        [s.aiToolConfidence, false],
        [s.branchName, true],
        [s.diff.filesChanged, false],
        [s.diff.totalInsertions, false],
        [s.diff.totalDeletions, false],
        [s.diff.netLines, false],
        [s.changeType, true],
        [s.changeTypeConfidence, false],
        [testResult ? testResult.passed : '', false],
        [testResult ? testResult.failed : '', false],
        [annotation && annotation.correctness ? annotation.correctness : '', false],
        [annotation && annotation.completeness ? annotation.completeness : '', false],
        [annotation && annotation.effortToIntegrate ? annotation.effortToIntegrate : '', false],
        [annotation && annotation.promptText ? annotation.promptText : '', true],
        [churn && churn.survivalRate !== undefined ? churn.survivalRate : '', false],
        [formatSurvival30d(churn?.survival30d), false],
        [annotation && annotation.taskComplexity ? annotation.taskComplexity : '', true],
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
  private static migrateSession(session: TraceSession): TraceSession {
    if (!session.version || session.version < 1) {
      if (!session.diff) {
        session.diff = { filesChanged: 0, totalInsertions: 0, totalDeletions: 0, netLines: 0, files: [] };
      }
      if (!session.changeType) session.changeType = 'unknown';
      if (!session.changeTypeConfidence) session.changeTypeConfidence = 0.0;
      if (session.testResult === undefined) session.testResult = null;
    }
    return session;
  }
}
