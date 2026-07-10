import * as fs from 'fs';
import * as path from 'path';

/**
 * Installs/uninstalls the DevTrace hook entries into Claude Code's
 * ~/.claude/settings.json (PostToolUse + SessionStart), so `devtrace
 * claude-hook` runs as a first-party structured-event capture source
 * instead of transcript scraping. See docs/plans/03b Gap 1.
 *
 * Merge, don't clobber: only DevTrace's own hook entries are added/removed;
 * any other hooks or settings keys already present are preserved untouched.
 *
 * Path resolution mirrors src/hooks.ts's git-hook bake-in pattern: an
 * absolute node execPath + absolute script path resolved once at install
 * time, so the hook command never needs PATH or a network/registry hit.
 */

const POST_TOOL_USE_MATCHER = 'Edit|Write|MultiEdit';

interface ClaudeHookEntry {
  type: 'command';
  command: string;
  __devtrace__?: boolean;
}

interface ClaudeHookMatcherBlock {
  matcher?: string;
  hooks: ClaudeHookEntry[];
}

interface ClaudeSettings {
  hooks?: {
    PostToolUse?: ClaudeHookMatcherBlock[];
    SessionStart?: ClaudeHookMatcherBlock[];
    [key: string]: ClaudeHookMatcherBlock[] | undefined;
  };
  [key: string]: unknown;
}

/** Resolves the absolute invocation command for the DevTrace hook subcommand. */
function resolveInvocationCommand(): string {
  const execPath = process.execPath;
  const scriptPath = path.resolve(require.main?.filename ?? process.argv[1]);
  return `"${execPath}" "${scriptPath}" claude-hook`;
}

/**
 * Resolves the target settings.json path. Honors CLAUDE_SETTINGS_PATH as a
 * test/override hook (mirrors DEVTRACE_HOME's role for src/config.ts),
 * falling back to the real ~/.claude/settings.json.
 */
export function resolveClaudeSettingsPath(): string {
  if (process.env.CLAUDE_SETTINGS_PATH) {
    return process.env.CLAUDE_SETTINGS_PATH;
  }
  const homeDir = process.env.HOME || process.env.USERPROFILE || '';
  return path.join(homeDir, '.claude', 'settings.json');
}

function loadSettings(settingsPath: string): ClaudeSettings {
  if (!fs.existsSync(settingsPath)) return {};
  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSettings(settingsPath: string, settings: ClaudeSettings): void {
  const dir = path.dirname(settingsPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
}

/**
 * Inserts (or replaces) a DevTrace-owned hook entry within a given event's
 * matcher blocks, without touching any other tool's blocks or hook entries.
 */
function upsertHookEntry(
  blocks: ClaudeHookMatcherBlock[] | undefined,
  matcher: string | undefined,
  command: string
): ClaudeHookMatcherBlock[] {
  const result = blocks ? blocks.map(b => ({ ...b, hooks: [...b.hooks] })) : [];

  // Strip any pre-existing DevTrace entries first (idempotent reinstall / upgrade path),
  // dropping now-empty matcher blocks that only contained our entry.
  for (let i = result.length - 1; i >= 0; i--) {
    result[i].hooks = result[i].hooks.filter(h => !h.__devtrace__);
    if (result[i].hooks.length === 0 && (result[i].matcher ?? undefined) === matcher) {
      result.splice(i, 1);
    }
  }

  const targetBlockIdx = result.findIndex(b => (b.matcher ?? undefined) === matcher);
  const entry: ClaudeHookEntry = { type: 'command', command, __devtrace__: true };

  if (targetBlockIdx !== -1) {
    result[targetBlockIdx].hooks.push(entry);
  } else {
    const block: ClaudeHookMatcherBlock = matcher !== undefined ? { matcher, hooks: [entry] } : { hooks: [entry] };
    result.push(block);
  }

  return result;
}

/** Removes only DevTrace-owned hook entries from a given event's matcher blocks. */
function removeHookEntries(blocks: ClaudeHookMatcherBlock[] | undefined): ClaudeHookMatcherBlock[] | undefined {
  if (!blocks) return blocks;
  const result: ClaudeHookMatcherBlock[] = [];
  for (const b of blocks) {
    const hooks = b.hooks.filter(h => !h.__devtrace__);
    if (hooks.length > 0) {
      result.push({ ...b, hooks });
    }
  }
  return result;
}

export interface ClaudeHookInstallResult {
  settingsPath: string;
  before: ClaudeSettings;
  after: ClaudeSettings;
}

/**
 * Installs DevTrace's PostToolUse (Edit|Write|MultiEdit) and SessionStart
 * hooks into Claude Code's settings.json. Merge-only: preserves any
 * pre-existing unrelated settings keys and other tools' hook entries.
 * Safe to run repeatedly (replaces only DevTrace's own entries).
 */
export function installClaudeHooks(): ClaudeHookInstallResult {
  const settingsPath = resolveClaudeSettingsPath();
  const before = loadSettings(settingsPath);
  const command = resolveInvocationCommand();

  const after: ClaudeSettings = { ...before, hooks: { ...(before.hooks ?? {}) } };
  after.hooks!.PostToolUse = upsertHookEntry(before.hooks?.PostToolUse, POST_TOOL_USE_MATCHER, command);
  after.hooks!.SessionStart = upsertHookEntry(before.hooks?.SessionStart, undefined, command);

  saveSettings(settingsPath, after);
  return { settingsPath, before, after };
}

/**
 * Removes only DevTrace's PostToolUse/SessionStart hook entries from
 * settings.json, leaving everything else (other hooks, unrelated settings
 * keys) untouched.
 */
export function uninstallClaudeHooks(): ClaudeHookInstallResult {
  const settingsPath = resolveClaudeSettingsPath();
  const before = loadSettings(settingsPath);

  const after: ClaudeSettings = { ...before };
  if (before.hooks) {
    after.hooks = { ...before.hooks };
    after.hooks.PostToolUse = removeHookEntries(before.hooks.PostToolUse);
    after.hooks.SessionStart = removeHookEntries(before.hooks.SessionStart);
    // Drop empty arrays entirely so uninstall doesn't leave clutter like `"PostToolUse": []`.
    if (after.hooks.PostToolUse && after.hooks.PostToolUse.length === 0) delete after.hooks.PostToolUse;
    if (after.hooks.SessionStart && after.hooks.SessionStart.length === 0) delete after.hooks.SessionStart;
    if (Object.keys(after.hooks).length === 0) delete after.hooks;
  }

  saveSettings(settingsPath, after);
  return { settingsPath, before, after };
}

/** Counts DevTrace-owned hook entries currently present, for summary printing. */
export function countDevtraceEntries(settings: ClaudeSettings): number {
  let count = 0;
  for (const key of ['PostToolUse', 'SessionStart'] as const) {
    const blocks = settings.hooks?.[key];
    if (!blocks) continue;
    for (const b of blocks) {
      count += b.hooks.filter(h => h.__devtrace__).length;
    }
  }
  return count;
}
