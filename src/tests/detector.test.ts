import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { GitTracker } from '../git';
import { AIDetector } from '../detector';
import { TrailerParser } from '../capture/trailers';
import { makeTempDir, removeDir, initGitRepo } from './helpers';

// T0.5 — Trailer-first tiered AI detection.

test('TrailerParser (pure, synthetic inputs)', () => {
  // Claude Code: Co-Authored-By trailer, case-insensitive key
  const claudeMatches = TrailerParser.parse(
    'Add feature\n\nCo-Authored-By: Claude <noreply@anthropic.com>'
  );
  assert.equal(claudeMatches.length, 1, 'Claude trailer should produce exactly one match');
  assert.equal(claudeMatches[0].tool, 'claude-code', 'Claude trailer should match claude-code');
  assert.equal(claudeMatches[0].pattern, 'trailer:claude-code', `Expected pattern trailer:claude-code, got ${claudeMatches[0].pattern}`);

  // Claude Code: "Generated with Claude Code" line (no formal trailer)
  const claudeGenMatches = TrailerParser.parse('Fix bug\n\n🤖 Generated with Claude Code');
  assert.ok(claudeGenMatches.some(m => m.tool === 'claude-code'), 'Generated-with-Claude-Code line should match claude-code');

  // Copilot: bot-email co-authored-by trailer
  const copilotMatches = TrailerParser.parse(
    'Implement thing\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>'
  );
  assert.ok(copilotMatches.some(m => m.tool === 'copilot'), 'Copilot bot-email trailer should match copilot');

  // Copilot: Agent-Logs-Url trailer (agent mode)
  const copilotAgentMatches = TrailerParser.parse('Refactor\n\nAgent-Logs-Url: https://example.com/logs/123');
  assert.ok(copilotAgentMatches.some(m => m.tool === 'copilot'), 'Agent-Logs-Url trailer should match copilot');

  // Cursor trailer
  const cursorMatches = TrailerParser.parse(
    'Update docs\n\nCo-authored-by: Cursor <cursoragent@cursor.com>'
  );
  assert.ok(cursorMatches.some(m => m.tool === 'cursor'), 'Cursor trailer should match cursor');

  // Codex: unverified-pattern reason
  const codexMatches = TrailerParser.parse(
    'Add tests\n\nCo-authored-by: Codex <noreply@openai.com>'
  );
  assert.ok(codexMatches.some(m => m.tool === 'codex' && m.pattern === 'unverified-pattern'), 'Codex trailer should match codex with unverified-pattern');

  // Aider: author-name suffix convention (requires author name passed in)
  const aiderSuffixMatches = TrailerParser.parse('Quick fix', 'Jane Doe (aider)');
  assert.ok(aiderSuffixMatches.some(m => m.tool === 'aider'), 'Aider author-name suffix should match aider');

  // Aider: message prefix convention
  const aiderPrefixMatches = TrailerParser.parse('aider: refactor module');
  assert.ok(aiderPrefixMatches.some(m => m.tool === 'aider'), 'Aider message-prefix convention should match aider');

  // Assisted-by: agent:model trailer, model extraction
  const assistedMatches = TrailerParser.parse('Improve perf\n\nAssisted-by: claude:opus-4.6');
  assert.equal(assistedMatches.length, 1, 'Assisted-by should produce exactly one match');
  assert.equal(assistedMatches[0].tool, 'claude-code', 'Assisted-by should resolve agent token to claude-code');
  assert.equal(assistedMatches[0].model, 'opus-4.6', `Expected model opus-4.6, got ${assistedMatches[0].model}`);

  // No signal
  const noMatches = TrailerParser.parse('Just a normal commit message with no trailers');
  assert.equal(noMatches.length, 0, 'Plain commit message should produce no trailer matches');
});

test('AIDetector tiered confidence', async (t) => {
  const repoDir = makeTempDir('detector-repo');
  initGitRepo(repoDir);

  await t.test('Tier 1: trailer-confirmed Claude commit', () => {
    fs.writeFileSync(path.join(repoDir, 'trailer-claude.txt'), 'x'.repeat(5));
    execSync('git add .', { cwd: repoDir });
    execFileSync('git', [
      'commit', '-m',
      'Add trailer-claude fixture\n\nCo-Authored-By: Claude <noreply@anthropic.com>'
    ], { cwd: repoDir });
    const trailerClaudeCommit = GitTracker.resolveRef('HEAD', repoDir)!;
    const trailerClaudeParent = GitTracker.resolveRef('HEAD~1', repoDir)!;
    const trailerClaudeDiff = GitTracker.getDiff(trailerClaudeParent, trailerClaudeCommit, repoDir);
    const trailerClaudeResult = AIDetector.detect(trailerClaudeCommit, trailerClaudeDiff, repoDir);
    assert.equal(trailerClaudeResult.tool, 'claude-code', `Expected claude-code, got ${trailerClaudeResult.tool}`);
    assert.ok(trailerClaudeResult.confidence >= 0.9, `Expected confidence >= 0.9, got ${trailerClaudeResult.confidence}`);
    assert.equal(trailerClaudeResult.tier, 1, `Expected tier 1, got ${trailerClaudeResult.tier}`);
    assert.ok(trailerClaudeResult.reasons.some(r => r.startsWith('trailer:')), 'Reasons should name the trailer signal');
  });

  await t.test('Tier 3: velocity-only heuristic (rapid commit, no trailer)', () => {
    const veloBase = new Date();
    const veloParentDate = new Date(veloBase.getTime() - 10 * 1000).toISOString(); // 10s before child
    fs.writeFileSync(path.join(repoDir, 'velo-parent.txt'), 'seed\n');
    execSync('git add .', { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'Velocity parent commit'], {
      cwd: repoDir,
      env: { ...process.env, GIT_AUTHOR_DATE: veloParentDate, GIT_COMMITTER_DATE: veloParentDate }
    });
    const veloParentCommit = GitTracker.resolveRef('HEAD', repoDir)!;

    const veloChildDate = veloBase.toISOString();
    const veloLines = Array(25).fill('console.log("velocity");').join('\n') + '\n';
    fs.writeFileSync(path.join(repoDir, 'velo-child.txt'), veloLines);
    execSync('git add .', { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'Velocity child commit, no trailer'], {
      cwd: repoDir,
      env: { ...process.env, GIT_AUTHOR_DATE: veloChildDate, GIT_COMMITTER_DATE: veloChildDate }
    });
    const veloChildCommit = GitTracker.resolveRef('HEAD', repoDir)!;
    const veloDiff = GitTracker.getDiff(veloParentCommit, veloChildCommit, repoDir);
    const veloResult = AIDetector.detect(veloChildCommit, veloDiff, repoDir);
    assert.equal(veloResult.tier, 3, `Expected tier 3 (heuristic), got ${veloResult.tier}`);
    assert.ok(veloResult.confidence <= 0.5, `Expected confidence <= 0.5 for heuristic-only signal, got ${veloResult.confidence}`);
    assert.ok(veloResult.reasons.some(r => r.startsWith('heuristic:velocity')), 'Reasons should name heuristic:velocity');
  });

  await t.test('Tier 0: no-signal commit (regression test for the fabricated-1.0 bug)', () => {
    fs.writeFileSync(path.join(repoDir, 'no-signal.txt'), 'small change\n');
    execSync('git add .', { cwd: repoDir });
    execSync('git commit -m "A plain human commit with no AI signal whatsoever"', { cwd: repoDir });
    const noSignalCommit = GitTracker.resolveRef('HEAD', repoDir)!;
    const noSignalParent = GitTracker.resolveRef('HEAD~1', repoDir)!;
    const noSignalDiff = GitTracker.getDiff(noSignalParent, noSignalCommit, repoDir);
    const noSignalResult = AIDetector.detect(noSignalCommit, noSignalDiff, repoDir);
    assert.equal(noSignalResult.tool, 'none', `Expected tool 'none', got ${noSignalResult.tool}`);
    assert.equal(noSignalResult.tier, 0, `Expected tier 0, got ${noSignalResult.tier}`);
    assert.ok(noSignalResult.confidence <= 0.3, `Expected confidence <= 0.3 (not fabricated 1.0), got ${noSignalResult.confidence}`);
  });

  t.after(() => removeDir(repoDir));
});
