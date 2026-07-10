import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { ClaudeCaptureSource, slugifyCwd } from '../capture/claude';
import { makeTempDir, removeDir, writeClaudeTranscript } from './helpers';

// T0.4 — Claude Code capture: transcript path, JSONL parsing, repo
// correlation (fixture-driven, no real home-dir access).

test('slugifyCwd', () => {
  assert.equal(
    slugifyCwd('/Users/david/Documents/DevTrace'),
    '-Users-david-Documents-DevTrace',
    'slugifyCwd should replace / with - for a plain path'
  );
  assert.equal(
    slugifyCwd('/Users/david/Desktop/claude_maxxing'),
    '-Users-david-Desktop-claude-maxxing',
    'slugifyCwd should replace underscores with - (verified empirically)'
  );
  assert.equal(
    slugifyCwd('/Users/david/Documents/orbit/.claude/worktrees/ux-overhaul'),
    '-Users-david-Documents-orbit--claude-worktrees-ux-overhaul',
    'slugifyCwd should replace . with - too, producing -- at a /. boundary (verified empirically)'
  );
});

test('ClaudeCaptureSource (fixture-driven, no real home-dir access)', async (t) => {
  const claudeFixtureDir = makeTempDir('claude-fixtures');
  const repoACwd = '/fixture/repo-a';
  const repoBCwd = '/fixture/repo-b';
  const repoADir = path.join(claudeFixtureDir, slugifyCwd(repoACwd));
  const repoBDir = path.join(claudeFixtureDir, slugifyCwd(repoBCwd));

  const sourceA = new ClaudeCaptureSource(claudeFixtureDir);

  await t.test('prompt extraction returns newest-session prompt/model/session', () => {
    // Older session for repo A (should be superseded by the newer one below).
    writeClaudeTranscript(path.join(repoADir, 'session-old.jsonl'), {
      sessionId: 'session-old',
      userPrompt: 'An older prompt that should not win.',
      model: 'claude-opus-4-7',
      timestampBase: Date.now() - 60_000
    });
    // Newest session for repo A: this is the one extraction should return.
    writeClaudeTranscript(path.join(repoADir, 'session-new.jsonl'), {
      sessionId: 'session-new',
      userPrompt: 'Implement the retro-scan MVP for repo A.',
      model: 'claude-sonnet-5',
      timestampBase: Date.now()
    });

    const resultA = sourceA.getLatestPrompt(repoACwd);
    assert.ok(resultA !== null, 'Expected a prompt result for repo A');
    assert.equal(
      resultA!.promptText, 'Implement the retro-scan MVP for repo A.',
      `Expected newest-session prompt text, got: ${resultA?.promptText}`
    );
    assert.equal(resultA!.model, 'claude-sonnet-5', `Expected model claude-sonnet-5, got ${resultA?.model}`);
    assert.equal(resultA!.sessionId, 'session-new', `Expected sessionId session-new, got ${resultA?.sessionId}`);
  });

  await t.test('repo correlation (two project dirs, only matching cwd used)', () => {
    writeClaudeTranscript(path.join(repoBDir, 'session-b.jsonl'), {
      sessionId: 'session-b',
      userPrompt: 'This prompt belongs to a completely different repo.',
      model: 'claude-opus-4-7',
      timestampBase: Date.now() + 120_000 // even newer than repo A's, but must not leak across repos
    });

    const resultAAfterB = sourceA.getLatestPrompt(repoACwd);
    assert.ok(resultAAfterB !== null, 'Expected repo A result to still resolve after repo B fixture added');
    assert.equal(
      resultAAfterB!.promptText, 'Implement the retro-scan MVP for repo A.',
      'Repo A extraction must not be contaminated by repo B\'s newer transcript (cross-project contamination regression test)'
    );

    const resultB = sourceA.getLatestPrompt(repoBCwd);
    assert.ok(resultB !== null, 'Expected a prompt result for repo B');
    assert.equal(
      resultB!.promptText, 'This prompt belongs to a completely different repo.',
      `Expected repo B prompt text, got: ${resultB?.promptText}`
    );
  });

  await t.test('malformed-line tolerance', () => {
    const repoCCwd = '/fixture/repo-c';
    const repoCDir = path.join(claudeFixtureDir, slugifyCwd(repoCCwd));
    fs.mkdirSync(repoCDir, { recursive: true });
    const malformedContent = [
      '{not valid json at all',
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'Valid prompt despite neighbors.' }, sessionId: 'session-c', timestamp: new Date().toISOString() }),
      '',
      '   ',
      '{"type":"assistant","message":{"model":"claude-sonnet-5"',  // truncated/malformed
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(repoCDir, 'session-c.jsonl'), malformedContent);

    const resultC = sourceA.getLatestPrompt(repoCCwd);
    assert.ok(resultC !== null, 'Expected malformed-line-tolerant parse to still find the valid prompt');
    assert.equal(
      resultC!.promptText, 'Valid prompt despite neighbors.',
      `Expected valid prompt extracted despite malformed neighboring lines, got: ${resultC?.promptText}`
    );
  });

  await t.test('absent dir -> null', () => {
    const resultMissing = sourceA.getLatestPrompt('/fixture/repo-does-not-exist');
    assert.equal(resultMissing, null, 'Expected null when the project directory does not exist');

    const sourceMissingBase = new ClaudeCaptureSource(path.join(claudeFixtureDir, 'nonexistent-base'));
    const resultMissingBase = sourceMissingBase.getLatestPrompt(repoACwd);
    assert.equal(resultMissingBase, null, 'Expected null when the base directory itself does not exist');
  });

  t.after(() => removeDir(claudeFixtureDir));
});
