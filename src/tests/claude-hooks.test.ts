import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { handleHookEvent, CLAUDE_LEDGER_FILENAME, CLAUDE_HOOK_LOG_FILENAME } from '../claude-hooks';
import { installClaudeHooks, uninstallClaudeHooks, resolveClaudeSettingsPath, countDevtraceEntries } from '../claude-hook-install';
import { correlateCommitWithLedger, TIER2_CONFIDENCE } from '../claude-correlate';
import { makeTempDir, removeDir } from './helpers';

// T1.4 — first-party Claude Code capture via hooks (tier-2 instrumented).
// Fixture-driven: no real ~/.claude access (CLAUDE_SETTINGS_PATH override + temp dirs).

test('handleHookEvent: PostToolUse Edit -> ledger line with correct deltas, no prompt text', () => {
  const repo = makeTempDir('claude-hook-repo');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });

    const payload = {
      session_id: 'sess-1',
      transcript_path: '/should/never/be/stored.jsonl',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'Edit',
      tool_input: {
        file_path: path.join(repo, 'src', 'foo.ts'),
        old_string: 'line1\nline2',
        new_string: 'line1\nline2\nline3\nline4'
      },
      tool_response: { some: 'response text that must never be stored' }
    };

    const wrote = handleHookEvent(payload);
    assert.equal(wrote, true, 'Expected a ledger line to be written for a supported PostToolUse event');

    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    assert.ok(fs.existsSync(ledgerPath), 'Expected ledger file to exist');

    const lines = fs.readFileSync(ledgerPath, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const event = JSON.parse(lines[0]);

    assert.equal(event.kind, 'edit');
    assert.equal(event.sessionId, 'sess-1');
    assert.equal(event.tool, 'Edit');
    assert.equal(event.filePath, path.join('src', 'foo.ts'));
    assert.equal(event.linesAdded, 4, 'new_string has 4 lines');
    assert.equal(event.linesRemoved, 2, 'old_string has 2 lines');
    assert.ok(typeof event.ts === 'string' && !Number.isNaN(Date.parse(event.ts)));

    // Privacy commitment: no prompt/content/transcript-path fields anywhere in the ledger line.
    const raw = lines[0];
    assert.ok(!raw.includes('response text'), 'tool_response content must never be persisted');
    assert.ok(!raw.includes('should/never/be/stored'), 'transcript_path must never be persisted');
    assert.ok(!raw.includes('line1') && !raw.includes('line3'), 'old_string/new_string contents must never be persisted');
    assert.deepEqual(Object.keys(event).sort(), ['filePath', 'kind', 'linesAdded', 'linesRemoved', 'sessionId', 'tool', 'ts'].sort());
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: Write (new file) -> pure insertion delta', () => {
  const repo = makeTempDir('claude-hook-write');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const payload = {
      session_id: 'sess-2',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'Write',
      tool_input: {
        file_path: path.join(repo, 'new-file.ts'),
        content: 'a\nb\nc'
      }
    };
    handleHookEvent(payload);
    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    const event = JSON.parse(fs.readFileSync(ledgerPath, 'utf8').trim());
    assert.equal(event.linesAdded, 3);
    assert.equal(event.linesRemoved, 0);
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: MultiEdit sums deltas across edits', () => {
  const repo = makeTempDir('claude-hook-multiedit');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const payload = {
      session_id: 'sess-3',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'MultiEdit',
      tool_input: {
        file_path: path.join(repo, 'multi.ts'),
        edits: [
          { old_string: 'a', new_string: 'a\nb' },
          { old_string: 'x\ny', new_string: '' }
        ]
      }
    };
    handleHookEvent(payload);
    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    const event = JSON.parse(fs.readFileSync(ledgerPath, 'utf8').trim());
    // edit 1: old 1 line -> new 2 lines (added 2, removed 1); edit 2: old 2 lines -> new '' (added 0, removed 2)
    assert.equal(event.linesAdded, 2);
    assert.equal(event.linesRemoved, 3);
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: SessionStart -> ledger line with model, no other fields', () => {
  const repo = makeTempDir('claude-hook-session-start');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const payload = {
      session_id: 'sess-4',
      cwd: repo,
      hook_event_name: 'SessionStart',
      model: 'claude-sonnet-5'
    };
    const wrote = handleHookEvent(payload);
    assert.equal(wrote, true);
    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    const event = JSON.parse(fs.readFileSync(ledgerPath, 'utf8').trim());
    assert.equal(event.kind, 'session-start');
    assert.equal(event.sessionId, 'sess-4');
    assert.equal(event.model, 'claude-sonnet-5');
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: repo without .devtrace/ -> silent no-op', () => {
  const repo = makeTempDir('claude-hook-uninitialized');
  try {
    const payload = {
      session_id: 'sess-5',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: path.join(repo, 'foo.ts'), old_string: 'a', new_string: 'b' }
    };
    const wrote = handleHookEvent(payload);
    assert.equal(wrote, false, 'Expected no-op when .devtrace/ does not exist');
    assert.ok(!fs.existsSync(path.join(repo, '.devtrace')), 'Must not create .devtrace/ as a side effect');
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: unsupported tool_name -> no-op, no crash', () => {
  const repo = makeTempDir('claude-hook-unsupported-tool');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const payload = {
      session_id: 'sess-6',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'ls' }
    };
    const wrote = handleHookEvent(payload);
    assert.equal(wrote, false);
    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    assert.ok(!fs.existsSync(ledgerPath), 'Expected no ledger file for an unrelated tool');
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: malformed/missing payload fields -> no throw, no-op', () => {
  const repo = makeTempDir('claude-hook-malformed');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });

    assert.doesNotThrow(() => handleHookEvent(null));
    assert.doesNotThrow(() => handleHookEvent(undefined));
    assert.doesNotThrow(() => handleHookEvent('not an object'));
    assert.doesNotThrow(() => handleHookEvent(42));
    assert.doesNotThrow(() => handleHookEvent([]));
    assert.equal(handleHookEvent({}), false);
    assert.equal(handleHookEvent({ cwd: repo, hook_event_name: 'PostToolUse' }), false, 'missing session_id');
    assert.equal(handleHookEvent({ cwd: repo, session_id: 'x' }), false, 'missing hook_event_name');
    assert.equal(
      handleHookEvent({ cwd: repo, session_id: 'x', hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 123 } }),
      false,
      'non-string file_path should no-op, not throw'
    );
    assert.equal(
      handleHookEvent({ cwd: repo, session_id: 'x', hook_event_name: 'SomethingUnknown' }),
      false,
      'unrecognized hook_event_name should no-op'
    );

    const ledgerPath = path.join(repo, '.devtrace', CLAUDE_LEDGER_FILENAME);
    assert.ok(!fs.existsSync(ledgerPath), 'No ledger line should have been written by any malformed payload');
  } finally {
    removeDir(repo);
  }
});

test('handleHookEvent: rejects file paths that resolve outside the repo', () => {
  const repo = makeTempDir('claude-hook-outside-repo');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const payload = {
      session_id: 'sess-7',
      cwd: repo,
      hook_event_name: 'PostToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: '/etc/passwd', old_string: 'a', new_string: 'b' }
    };
    const wrote = handleHookEvent(payload);
    assert.equal(wrote, false, 'Expected no-op for a file path outside the repo root');
  } finally {
    removeDir(repo);
  }
});

test('claude-install / claude-uninstall: round-trip preserves unrelated settings keys', () => {
  const settingsDir = makeTempDir('claude-settings');
  const settingsPath = path.join(settingsDir, 'settings.json');
  const prevEnv = process.env.CLAUDE_SETTINGS_PATH;
  process.env.CLAUDE_SETTINGS_PATH = settingsPath;

  try {
    // Pre-existing settings: an unrelated top-level key, an unrelated hook, and an
    // unrelated PostToolUse matcher block that must survive untouched.
    const preExisting = {
      someOtherSetting: 'keep-me',
      hooks: {
        PostToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo unrelated' }] }
        ],
        Stop: [
          { hooks: [{ type: 'command', command: 'echo stop-hook' }] }
        ]
      }
    };
    fs.mkdirSync(settingsDir, { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify(preExisting, null, 2));

    const installResult = installClaudeHooks();
    const installed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

    assert.equal(installed.someOtherSetting, 'keep-me', 'Unrelated top-level key must survive install');
    assert.equal(installed.hooks.Stop[0].hooks[0].command, 'echo stop-hook', 'Unrelated Stop hook must survive install');

    const bashBlock = installed.hooks.PostToolUse.find((b: any) => b.matcher === 'Bash');
    assert.ok(bashBlock, 'Unrelated Bash PostToolUse block must survive install');
    assert.equal(bashBlock.hooks[0].command, 'echo unrelated');

    const devtraceBlock = installed.hooks.PostToolUse.find((b: any) => b.matcher === 'Edit|Write|MultiEdit');
    assert.ok(devtraceBlock, 'Expected a DevTrace PostToolUse block with matcher Edit|Write|MultiEdit');
    assert.equal(devtraceBlock.hooks.length, 1);
    assert.ok(devtraceBlock.hooks[0].command.includes('claude-hook'));
    assert.equal(devtraceBlock.hooks[0].__devtrace__, true);

    assert.ok(installed.hooks.SessionStart, 'Expected a SessionStart block to be added');
    assert.equal(installed.hooks.SessionStart.length, 1);
    assert.ok(installed.hooks.SessionStart[0].hooks[0].command.includes('claude-hook'));

    assert.equal(countDevtraceEntries(installResult.after), 2);

    // Re-running install should be idempotent (still exactly one DevTrace entry per event).
    installClaudeHooks();
    const reinstalled = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const devtraceBlock2 = reinstalled.hooks.PostToolUse.find((b: any) => b.matcher === 'Edit|Write|MultiEdit');
    assert.equal(devtraceBlock2.hooks.length, 1, 'Reinstall must not duplicate DevTrace hook entries');

    // Now uninstall.
    const uninstallResult = uninstallClaudeHooks();
    const uninstalled = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

    assert.equal(uninstalled.someOtherSetting, 'keep-me', 'Unrelated top-level key must survive uninstall');
    assert.equal(uninstalled.hooks.Stop[0].hooks[0].command, 'echo stop-hook', 'Unrelated Stop hook must survive uninstall');
    const bashBlockAfter = uninstalled.hooks.PostToolUse.find((b: any) => b.matcher === 'Bash');
    assert.ok(bashBlockAfter, 'Unrelated Bash PostToolUse block must survive uninstall');

    const devtraceBlockAfter = (uninstalled.hooks.PostToolUse || []).find((b: any) => b.matcher === 'Edit|Write|MultiEdit');
    assert.ok(!devtraceBlockAfter, 'DevTrace PostToolUse block should be gone after uninstall');
    assert.ok(!uninstalled.hooks.SessionStart, 'SessionStart block (DevTrace-only) should be removed entirely after uninstall');

    assert.equal(countDevtraceEntries(uninstallResult.after), 0);
    assert.equal(resolveClaudeSettingsPath(), settingsPath, 'CLAUDE_SETTINGS_PATH override must be honored');
  } finally {
    if (prevEnv === undefined) delete process.env.CLAUDE_SETTINGS_PATH;
    else process.env.CLAUDE_SETTINGS_PATH = prevEnv;
    removeDir(settingsDir);
  }
});

test('claude-install: creates settings.json from scratch when none exists', () => {
  const settingsDir = makeTempDir('claude-settings-fresh');
  const settingsPath = path.join(settingsDir, 'nested', 'settings.json');
  const prevEnv = process.env.CLAUDE_SETTINGS_PATH;
  process.env.CLAUDE_SETTINGS_PATH = settingsPath;

  try {
    assert.ok(!fs.existsSync(settingsPath));
    installClaudeHooks();
    assert.ok(fs.existsSync(settingsPath), 'Expected settings.json (and parent dir) to be created');
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.ok(settings.hooks.PostToolUse);
    assert.ok(settings.hooks.SessionStart);
  } finally {
    if (prevEnv === undefined) delete process.env.CLAUDE_SETTINGS_PATH;
    else process.env.CLAUDE_SETTINGS_PATH = prevEnv;
    removeDir(settingsDir);
  }
});

test('correlateCommitWithLedger: upgrades to tier 2 when ledger has matching events', () => {
  const repo = makeTempDir('claude-correlate-basic');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const ledgerPath = path.join(repo, '.devtrace', 'claude-ledger.jsonl');
    fs.writeFileSync(ledgerPath, [
      JSON.stringify({ kind: 'session-start', ts: '2026-07-10T10:00:00.000Z', sessionId: 's1', model: 'claude-sonnet-5' }),
      JSON.stringify({ kind: 'edit', ts: '2026-07-10T10:01:00.000Z', sessionId: 's1', tool: 'Edit', filePath: 'src/a.ts', linesAdded: 3, linesRemoved: 1 }),
      JSON.stringify({ kind: 'edit', ts: '2026-07-10T10:02:00.000Z', sessionId: 's1', tool: 'Write', filePath: 'src/unrelated.ts', linesAdded: 5, linesRemoved: 0 })
    ].join('\n') + '\n');

    const result = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(result.matched, true);
    assert.deepEqual(result.matchedFiles, ['src/a.ts']);
    assert.deepEqual(result.sessionIds, ['s1']);
    assert.equal(TIER2_CONFIDENCE, 0.85);
  } finally {
    removeDir(repo);
  }
});

test('correlateCommitWithLedger: no match when files disjoint', () => {
  const repo = makeTempDir('claude-correlate-nomatch');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const ledgerPath = path.join(repo, '.devtrace', 'claude-ledger.jsonl');
    fs.writeFileSync(ledgerPath, JSON.stringify({
      kind: 'edit', ts: '2026-07-10T10:00:00.000Z', sessionId: 's1', tool: 'Edit', filePath: 'src/other.ts', linesAdded: 1, linesRemoved: 0
    }) + '\n');

    const result = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(result.matched, false);
  } finally {
    removeDir(repo);
  }
});

test('correlateCommitWithLedger: watermark prevents double-counting the same event across commits', () => {
  const repo = makeTempDir('claude-correlate-watermark');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const ledgerPath = path.join(repo, '.devtrace', 'claude-ledger.jsonl');
    fs.writeFileSync(ledgerPath, JSON.stringify({
      kind: 'edit', ts: '2026-07-10T10:00:00.000Z', sessionId: 's1', tool: 'Edit', filePath: 'src/a.ts', linesAdded: 1, linesRemoved: 0
    }) + '\n');

    const first = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(first.matched, true, 'First commit should consume the event');

    // Simulate a second commit touching the same file, no NEW ledger events since.
    const second = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(second.matched, false, 'Second commit must not re-consume the same watermarked event');

    // A brand-new event after the watermark should be picked up by a third commit.
    fs.appendFileSync(ledgerPath, JSON.stringify({
      kind: 'edit', ts: '2026-07-10T10:05:00.000Z', sessionId: 's1', tool: 'Edit', filePath: 'src/a.ts', linesAdded: 2, linesRemoved: 0
    }) + '\n');
    const third = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(third.matched, true, 'Third commit should pick up the new post-watermark event');
  } finally {
    removeDir(repo);
  }
});

test('correlateCommitWithLedger: no ledger file -> no match, no crash', () => {
  const repo = makeTempDir('claude-correlate-no-ledger');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const result = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(result.matched, false);
  } finally {
    removeDir(repo);
  }
});

test('correlateCommitWithLedger: malformed ledger lines tolerated', () => {
  const repo = makeTempDir('claude-correlate-malformed');
  try {
    fs.mkdirSync(path.join(repo, '.devtrace'), { recursive: true });
    const ledgerPath = path.join(repo, '.devtrace', 'claude-ledger.jsonl');
    fs.writeFileSync(ledgerPath, [
      '{not valid json',
      JSON.stringify({ kind: 'edit', ts: '2026-07-10T10:00:00.000Z', sessionId: 's1', tool: 'Edit', filePath: 'src/a.ts', linesAdded: 1, linesRemoved: 0 }),
      ''
    ].join('\n') + '\n');

    const result = correlateCommitWithLedger(repo, ['src/a.ts']);
    assert.equal(result.matched, true, 'Valid line should still be picked up despite malformed neighbor');
  } finally {
    removeDir(repo);
  }
});

test('CLAUDE_HOOK_LOG_FILENAME constant sanity (used for error logging path)', () => {
  assert.equal(CLAUDE_HOOK_LOG_FILENAME, 'hook.log');
});
