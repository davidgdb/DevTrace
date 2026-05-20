import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatSession {
  promptText: string;
  conversation: ChatMessage[];
}

export class ChatLogParser {
  /**
   * Attempts to parse chat logs from a user-supplied file path.
   */
  static parseUserFile(filePath: string): ChatSession | null {
    if (!fs.existsSync(filePath)) {
      return null;
    }

    try {
      const content = fs.readFileSync(filePath, 'utf8').trim();
      
      // Try JSON parsing
      try {
        const parsed = JSON.parse(content);
        // Standard Claude Code conversation JSON format
        if (parsed.events && Array.isArray(parsed.events)) {
          const conversation: ChatMessage[] = [];
          let promptText = '';

          for (const event of parsed.events) {
            if (event.type === 'user_message') {
              const text = event.text || '';
              if (!promptText) promptText = text;
              conversation.push({ role: 'user', text });
            } else if (event.type === 'assistant_message') {
              conversation.push({ role: 'assistant', text: event.text || '' });
            }
          }
          return { promptText, conversation };
        }
      } catch {
        // Fall back to treating it as plain text prompt
      }

      return {
        promptText: content,
        conversation: [{ role: 'user', text: content }]
      };
    } catch (error) {
      console.warn(`[DevTrace] Failed to parse user chat log: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Automatically attempts to parse the latest Claude Code session from ~/.claude/conversations/
   */
  static parseLatestClaudeCode(homeDir: string = process.env.HOME || process.env.USERPROFILE || ''): ChatSession | null {
    if (!homeDir) return null;
    
    const conversationsDir = path.join(homeDir, '.claude', 'conversations');
    if (!fs.existsSync(conversationsDir)) {
      return null;
    }

    try {
      const files = fs.readdirSync(conversationsDir)
        .filter(f => f.endsWith('.json'))
        .map(f => ({
          name: f,
          path: path.join(conversationsDir, f),
          mtime: fs.statSync(path.join(conversationsDir, f)).mtime.getTime()
        }));

      if (files.length === 0) return null;

      // Sort by modified time descending (newest first)
      files.sort((a, b) => b.mtime - a.mtime);
      const newestFile = files[0].path;

      return this.parseUserFile(newestFile);
    } catch (error) {
      console.warn(`[DevTrace] Failed to parse Claude Code chat logs: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Attempts to query Cursor's state database for recent chat panels using native sqlite3 client.
   * If sqlite3 is not installed, falls back to raw binary/string scanning.
   * Cross-platform compatible (handles macOS, Windows, Linux paths).
   */
  static parseLatestCursorChat(homeDir: string = process.env.HOME || process.env.USERPROFILE || ''): ChatSession | null {
    if (!homeDir) return null;

    let dbPath = '';
    if (process.platform === 'darwin') {
      dbPath = path.join(homeDir, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
    } else if (process.platform === 'win32') {
      dbPath = path.join(process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
    } else {
      dbPath = path.join(homeDir, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
    }

    if (!fs.existsSync(dbPath)) {
      return null;
    }

    const uniqueId = `temp_cursor_state_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const tempDbPath = path.join(os.tmpdir(), `${uniqueId}.vscdb`);
    const tempWalPath = `${tempDbPath}-wal`;
    const tempShmPath = `${tempDbPath}-shm`;

    const walPath = `${dbPath}-wal`;
    const shmPath = `${dbPath}-shm`;

    let chatState: any = null;

    try {
      // 1. Snapshot the database. Try executing sqlite3 CLI tool backup command first for atomic consistency.
      let snapshotSuccess = false;
      try {
        const backupRes = spawnSync('sqlite3', [dbPath, `.backup '${tempDbPath}'`]);
        if (backupRes.status === 0 && fs.existsSync(tempDbPath)) {
          snapshotSuccess = true;
        }
      } catch {}

      if (!snapshotSuccess) {
        // Fallback: Copy the main database file directly (ignoring WAL/SHM sidecars to prevent lock/SHM issues)
        fs.copyFileSync(dbPath, tempDbPath);
      }

      // 2. Try executing sqlite3 CLI tool first
      const query = "SELECT value FROM ItemTable WHERE key = 'workbench.panel.chatSidebar';";
      const result = spawnSync('sqlite3', [tempDbPath, query], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const resultRaw = result.status === 0 ? result.stdout.trim() : '';

      if (resultRaw) {
        try {
          const parsed = JSON.parse(resultRaw);
          if (parsed && parsed.chatState) {
            chatState = parsed.chatState;
          }
        } catch {}
      }

      // 3. Fallback: Parse binary/string if sqlite3 is missing or failed
      if (!chatState) {
        const binaryContent = fs.readFileSync(tempDbPath, 'latin1');
        chatState = this.extractChatStateFromBinary(binaryContent);
      }

      if (chatState && Array.isArray(chatState.chats)) {
        const chats = chatState.chats;
        if (chats.length === 0) return null;

        const latestChat = chats[chats.length - 1];
        if (latestChat && Array.isArray(latestChat.bubbles)) {
          const conversation: ChatMessage[] = [];
          let promptText = '';

          for (const bubble of latestChat.bubbles) {
            const role = bubble.type === 'user' ? 'user' : 'assistant';
            const text = bubble.text || '';
            if (role === 'user' && !promptText) promptText = text;
            conversation.push({ role, text });
          }

          return { promptText, conversation };
        }
      }
    } catch (error) {
      // Silent catch to prevent git hooks blocking
    } finally {
      // Cleanup copied temp files
      const toDelete = [tempDbPath, tempWalPath, tempShmPath];
      for (const f of toDelete) {
        if (fs.existsSync(f)) {
          try { fs.unlinkSync(f); } catch {}
        }
      }
    }

    return null;
  }

  /**
   * Scans a string (loaded with 'latin1' encoding) for JSON chatState structure.
   * Useful when sqlite3 CLI is not available on user's system.
   */
  private static extractChatStateFromBinary(content: string): any | null {
    const markers = ['{"chatState"', '{"chats"'];
    for (const marker of markers) {
      let searchStart = 0;
      while (true) {
        const matchIdx = content.indexOf(marker, searchStart);
        if (matchIdx === -1) break;

        let braceCount = 0;
        let inString = false;
        let escaped = false;
        let endIdx = -1;

        for (let i = matchIdx; i < content.length; i++) {
          const char = content[i];
          if (escaped) {
            escaped = false;
            continue;
          }
          if (char === '\\') {
            escaped = true;
            continue;
          }
          if (char === '"') {
            inString = !inString;
            continue;
          }
          if (!inString) {
            if (char === '{') {
              braceCount++;
            } else if (char === '}') {
              braceCount--;
              if (braceCount === 0) {
                endIdx = i;
                break;
              }
            }
          }
        }

        if (endIdx !== -1) {
          const jsonStr = content.substring(matchIdx, endIdx + 1);
          try {
            const parsed = JSON.parse(jsonStr);
            if (parsed && (parsed.chatState || parsed.chats)) {
              return parsed.chatState || parsed;
            }
          } catch {
            // Keep scanning if JSON parse failed
          }
        }
        searchStart = matchIdx + 1;
      }
    }
    return null;
  }
}
