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
    static parseLatestClaudeCode(homeDir = process.env.HOME || '') {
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
     * Attempts to query Cursor's state database for recent chat panels using native macOS sqlite3 CLI.
     */
    static parseLatestCursorChat(homeDir = process.env.HOME || '') {
        if (!homeDir || process.platform !== 'darwin')
            return null;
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
            const resultRaw = (0, child_process_1.execSync)(`sqlite3 "${tempDbPath}" "${query}"`, { encoding: 'utf8' }).trim();
            if (!resultRaw) {
                return null;
            }
            // Cursor serializes this state as JSON
            const parsed = JSON.parse(resultRaw);
            if (parsed && parsed.chatState && Array.isArray(parsed.chatState.chats)) {
                const chats = parsed.chatState.chats;
                if (chats.length === 0)
                    return null;
                // Get latest chat session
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
            // Fail silently without disrupting commit process
        }
        finally {
            // Clean up temp database file
            if (fs.existsSync(tempDbPath)) {
                try {
                    fs.unlinkSync(tempDbPath);
                }
                catch { }
            }
        }
        return null;
    }
}
exports.ChatLogParser = ChatLogParser;
