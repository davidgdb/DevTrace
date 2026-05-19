import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { ConfigManager } from './config';
import { TraceSession } from './types';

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

  /**
   * Appends a session object to the JSONL log file.
   */
  static appendSession(session: TraceSession, projectDir: string = process.cwd()): void {
    const jsonlPath = this.getJsonlPath(projectDir);
    session.version = this.CURRENT_VERSION;
    const line = JSON.stringify(session) + '\n';
    fs.appendFileSync(jsonlPath, line, 'utf8');
  }

  /**
   * Loads all sessions asynchronously using a streaming reader.
   * Performs basic migrations for outdated schema versions.
   */
  static async loadSessions(projectDir: string = process.cwd()): Promise<TraceSession[]> {
    const jsonlPath = this.getJsonlPath(projectDir);
    if (!fs.existsSync(jsonlPath)) {
      return [];
    }

    const sessions: TraceSession[] = [];
    const fileStream = fs.createReadStream(jsonlPath, 'utf8');
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const session = JSON.parse(trimmed) as TraceSession;
        sessions.push(this.migrateSession(session));
      } catch (error) {
        console.warn(`[DevTrace] Skipped corrupt log line: ${(error as Error).message}`);
      }
    }

    return sessions;
  }

  /**
   * Save (overwrite) all sessions. Typically used when modifying a session in-place
   * (e.g. adding annotations or updating churn data).
   */
  static saveAllSessions(sessions: TraceSession[], projectDir: string = process.cwd()): void {
    const jsonlPath = this.getJsonlPath(projectDir);
    // Write to a temporary file first for atomic replacement safety
    const tempPath = `${jsonlPath}.tmp`;
    
    const lines = sessions.map(s => {
      s.version = this.CURRENT_VERSION;
      return JSON.stringify(s);
    }).join('\n') + '\n';

    fs.writeFileSync(tempPath, lines, 'utf8');
    fs.renameSync(tempPath, jsonlPath);
  }

  /**
   * Exports the session logs into a standard format CSV loadable in R/Python.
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
      'survivalRate'
    ];

    const rows = [headers.join(',')];

    for (const s of sessions) {
      const escape = (val: any) => {
        if (val === null || val === undefined) return '';
        const str = String(val).replace(/"/g, '""');
        return str.includes(',') || str.includes('"') || str.includes('\n') ? `"${str}"` : str;
      };

      const testResult = s.testResult;
      const annotation = s.annotation;
      const churn = s.churn;

      const row = [
        s.id,
        s.timestamp,
        s.commitHash,
        s.parentCommitHash,
        s.captureMode,
        s.aiTool,
        s.aiToolConfidence,
        s.branchName,
        s.diff.filesChanged,
        s.diff.totalInsertions,
        s.diff.totalDeletions,
        s.diff.netLines,
        s.changeType,
        s.changeTypeConfidence,
        testResult ? testResult.passed : '',
        testResult ? testResult.failed : '',
        annotation && annotation.correctness ? annotation.correctness : '',
        annotation && annotation.completeness ? annotation.completeness : '',
        annotation && annotation.effortToIntegrate ? annotation.effortToIntegrate : '',
        annotation && annotation.promptText ? annotation.promptText : '',
        churn && churn.survivalRate !== undefined ? churn.survivalRate : ''
      ];

      rows.push(row.map(escape).join(','));
    }

    fs.writeFileSync(csvPath, rows.join('\n') + '\n', 'utf8');
    return csvPath;
  }

  /**
   * Migrate older schemas to ensure properties exist.
   */
  private static migrateSession(session: TraceSession): TraceSession {
    if (!session.version || session.version < 1) {
      // Setup default structures for safety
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
