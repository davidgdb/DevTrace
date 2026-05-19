import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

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
  static parseLatestClaudeCode(homeDir: string = process.env.HOME || ''): ChatSession | null {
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
   * Attempts to query Cursor's state database for recent chat panels using native macOS sqlite3 CLI.
   */
  static parseLatestCursorChat(homeDir: string = process.env.HOME || ''): ChatSession | null {
    if (!homeDir || process.platform !== 'darwin') return null;

    const dbPath = path.join(homeDir, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
    if (!fs.existsSync(dbPath)) {
      return null;
    }

    // Workaround SQLite locks by copying db to temporary file
    const tempDbPath = path.join(process.cwd(), '.devtrace', 'temp_cursor_state.vscdb');
    try {
      fs.copyFileSync(dbPath, tempDbPath);

      // Execute macOS native sqlite3 client to read the VS Code ItemTable
      const query = "SELECT value FROM ItemTable WHERE key = 'workbench.panel.chatSidebar' OR key LIKE '%chat%' LIMIT 1;";
      const resultRaw = execSync(`sqlite3 "${tempDbPath}" "${query}"`, { encoding: 'utf8' }).trim();

      if (!resultRaw) {
        return null;
      }

      // Cursor serializes this state as JSON
      const parsed = JSON.parse(resultRaw);
      if (parsed && parsed.chatState && Array.isArray(parsed.chatState.chats)) {
        const chats = parsed.chatState.chats;
        if (chats.length === 0) return null;

        // Get latest chat session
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
      // Fail silently without disrupting commit process
    } finally {
      // Clean up temp database file
      if (fs.existsSync(tempDbPath)) {
        try {
          fs.unlinkSync(tempDbPath);
        } catch {}
      }
    }

    return null;
  }
}
