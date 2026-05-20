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
exports.ChatLogParser = void 0;
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
class ChatLogParser {
    /**
     * Attempts to parse chat logs from a user-supplied file path.
     */
    static parseUserFile(filePath) {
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
                    const conversation = [];
                    let promptText = '';
                    for (const event of parsed.events) {
                        if (event.type === 'user_message') {
                            const text = event.text || '';
                            if (!promptText)
                                promptText = text;
                            conversation.push({ role: 'user', text });
                        }
                        else if (event.type === 'assistant_message') {
                            conversation.push({ role: 'assistant', text: event.text || '' });
                        }
                    }
                    return { promptText, conversation };
                }
            }
            catch {
                // Fall back to treating it as plain text prompt
            }
            return {
                promptText: content,
                conversation: [{ role: 'user', text: content }]
            };
        }
        catch (error) {
            console.warn(`[DevTrace] Failed to parse user chat log: ${error.message}`);
            return null;
        }
    }
    /**
     * Automatically attempts to parse the latest Claude Code session from ~/.claude/conversations/
     */
    static parseLatestClaudeCode(homeDir = process.env.HOME || process.env.USERPROFILE || '') {
        if (!homeDir)
            return null;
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
            if (files.length === 0)
                return null;
            // Sort by modified time descending (newest first)
            files.sort((a, b) => b.mtime - a.mtime);
            const newestFile = files[0].path;
            return this.parseUserFile(newestFile);
        }
        catch (error) {
            console.warn(`[DevTrace] Failed to parse Claude Code chat logs: ${error.message}`);
            return null;
        }
    }
    /**
     * Attempts to query Cursor's state database for recent chat panels using native sqlite3 client.
     * If sqlite3 is not installed, falls back to raw binary/string scanning.
     * Cross-platform compatible (handles macOS, Windows, Linux paths).
     */
    static parseLatestCursorChat(homeDir = process.env.HOME || process.env.USERPROFILE || '') {
        if (!homeDir)
            return null;
        let dbPath = '';
        if (process.platform === 'darwin') {
            dbPath = path.join(homeDir, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
        }
        else if (process.platform === 'win32') {
            dbPath = path.join(process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
        }
        else {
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
        let chatState = null;
        try {
            // 1. Snapshot the database. Try executing sqlite3 CLI tool backup command first for atomic consistency.
            let snapshotSuccess = false;
            try {
                const backupRes = (0, child_process_1.spawnSync)('sqlite3', [dbPath, `.backup '${tempDbPath}'`]);
                if (backupRes.status === 0 && fs.existsSync(tempDbPath)) {
                    snapshotSuccess = true;
                }
            }
            catch { }
            if (!snapshotSuccess) {
                // Fallback: Copy the main database file directly (ignoring WAL/SHM sidecars to prevent lock/SHM issues)
                fs.copyFileSync(dbPath, tempDbPath);
            }
            // 2. Try executing sqlite3 CLI tool first
            const query = "SELECT value FROM ItemTable WHERE key = 'workbench.panel.chatSidebar';";
            const result = (0, child_process_1.spawnSync)('sqlite3', [tempDbPath, query], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            const resultRaw = result.status === 0 ? result.stdout.trim() : '';
            if (resultRaw) {
                try {
                    const parsed = JSON.parse(resultRaw);
                    if (parsed && parsed.chatState) {
                        chatState = parsed.chatState;
                    }
                }
                catch { }
            }
            // 3. Fallback: Parse binary/string if sqlite3 is missing or failed
            if (!chatState) {
                const binaryContent = fs.readFileSync(tempDbPath, 'latin1');
                chatState = this.extractChatStateFromBinary(binaryContent);
            }
            if (chatState && Array.isArray(chatState.chats)) {
                const chats = chatState.chats;
                if (chats.length === 0)
                    return null;
                const latestChat = chats[chats.length - 1];
                if (latestChat && Array.isArray(latestChat.bubbles)) {
                    const conversation = [];
                    let promptText = '';
                    for (const bubble of latestChat.bubbles) {
                        const role = bubble.type === 'user' ? 'user' : 'assistant';
                        const text = bubble.text || '';
                        if (role === 'user' && !promptText)
                            promptText = text;
                        conversation.push({ role, text });
                    }
                    return { promptText, conversation };
                }
            }
        }
        catch (error) {
            // Silent catch to prevent git hooks blocking
        }
        finally {
            // Cleanup copied temp files
            const toDelete = [tempDbPath, tempWalPath, tempShmPath];
            for (const f of toDelete) {
                if (fs.existsSync(f)) {
                    try {
                        fs.unlinkSync(f);
                    }
                    catch { }
                }
            }
        }
        return null;
    }
    /**
     * Scans a string (loaded with 'latin1' encoding) for JSON chatState structure.
     * Useful when sqlite3 CLI is not available on user's system.
     */
    static extractChatStateFromBinary(content) {
        const markers = ['{"chatState"', '{"chats"'];
        for (const marker of markers) {
            let searchStart = 0;
            while (true) {
                const matchIdx = content.indexOf(marker, searchStart);
                if (matchIdx === -1)
                    break;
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
                        }
                        else if (char === '}') {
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
                    }
                    catch {
                        // Keep scanning if JSON parse failed
                    }
                }
                searchStart = matchIdx + 1;
            }
        }
        return null;
    }
}
exports.ChatLogParser = ChatLogParser;
