import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { StorageManager } from '../storage';
import { scanCommitHistory } from '../core/scan';
import { computeSurvival, computeWindowedSurvival, survivalRateFor, WindowedCommitInput } from '../core/survival';
import { makeTempDir, removeDir, initGitRepo, commitBackdated } from './helpers';

// T0.3 — Retroactive scan engine: Pass 1 (git log streaming + tiered
// classification) and Pass 2 (HEAD-blame-once survival), plus --fast
// and dedupe behavior. Fixture repo with ~8 backdated commits spanning
// the scan window, mixing trailer-confirmed AI commits and plain human
// commits, including one file that a later commit partially rewrites.

test('retroactive scan engine', async (t) => {
  const scanRepoDir = makeTempDir('scan-repo');
  initGitRepo(scanRepoDir);

  const dayMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const daysAgo = (n: number) => new Date(now - n * dayMs).toISOString();

  // Commit 1 (80d ago): human-authored initial commit, greenfield-shaped but small
  // (kept under the greenfield heuristic's 150-insertion threshold so it stays tier 0).
  fs.writeFileSync(path.join(scanRepoDir, 'README.md'), '# Scan fixture\n');
  execAdd(scanRepoDir);
  const c1 = commitBackdated(scanRepoDir, 'Initial commit', daysAgo(80));

  // Commit 2 (79d ago): AI-authored (Claude trailer) — introduces widget.ts, later
  // partially rewritten by commit 7. This is the "partial rewrite" fixture commit.
  const widgetOriginal = Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'widget.ts'), widgetOriginal);
  execAdd(scanRepoDir);
  const c2 = commitBackdated(
    scanRepoDir,
    'Add widget module\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    daysAgo(79)
  );

  // Commit 3 (70d ago): human-authored, plain, unrelated file.
  fs.writeFileSync(path.join(scanRepoDir, 'human-file-1.ts'), 'export const humanConst1 = 1;\n');
  execAdd(scanRepoDir);
  const c3 = commitBackdated(scanRepoDir, 'Add first human file', daysAgo(70));

  // Commit 4 (60d ago): AI-authored (Cursor trailer) — a file that survives untouched.
  const cursorFileContent = Array.from({ length: 15 }, (_, i) => `export const cursorLine${i} = ${i};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'cursor-module.ts'), cursorFileContent);
  execAdd(scanRepoDir);
  const c4 = commitBackdated(
    scanRepoDir,
    'Add cursor module\n\nCo-authored-by: Cursor <cursoragent@cursor.com>',
    daysAgo(60)
  );

  // Commit 5 (50d ago): human-authored, plain, unrelated file.
  fs.writeFileSync(path.join(scanRepoDir, 'human-file-2.ts'), 'export const humanConst2 = 2;\n');
  execAdd(scanRepoDir);
  const c5 = commitBackdated(scanRepoDir, 'Add second human file', daysAgo(50));

  // Commit 6 (40d ago): AI-authored (Claude trailer) — another file that survives untouched.
  const claudeFile2 = Array.from({ length: 12 }, (_, i) => `export const claudeLine${i} = ${i};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'claude-module-2.ts'), claudeFile2);
  execAdd(scanRepoDir);
  const c6 = commitBackdated(
    scanRepoDir,
    'Add second claude module\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    daysAgo(40)
  );

  // Commit 6b (38d ago): AI-authored (Claude trailer) — introduces windowed.ts, which is
  // then rewritten by commit 6c only 8 days later (within its own 30-day window). Both
  // commits are >=30d old relative to "now", so the window is fully closed for each,
  // giving a real "measured, strictly < 1" windowed-survival case distinct from c2's
  // (whose HEAD-survival-affecting rewrite happens *outside* its own +30d window).
  const windowedOriginal = Array.from({ length: 20 }, (_, i) => `export const wline${i} = ${i};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'windowed.ts'), windowedOriginal);
  execAdd(scanRepoDir);
  const c6b = commitBackdated(
    scanRepoDir,
    'Add windowed module\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    daysAgo(38)
  );

  // Commit 6c (30d ago): human-authored — rewrites half of windowed.ts within 8 days of
  // c6b, i.e. inside c6b's own +30d window (boundary ~= 8d ago).
  const windowedRewritten =
    Array.from({ length: 10 }, (_, i) => `export const wline${i} = ${i};`).join('\n') + '\n' +
    Array.from({ length: 10 }, (_, i) => `export const wRewritten${i} = ${i * 100};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'windowed.ts'), windowedRewritten);
  execAdd(scanRepoDir);
  const c6c = commitBackdated(scanRepoDir, 'Rewrite half of windowed module', daysAgo(30));

  // Commit 7 (20d ago): human-authored — partially rewrites widget.ts from commit 2,
  // replacing half of its lines. This is the commit that makes c2's HEAD survival strictly
  // between 0 and 1: some of its original 20 lines remain, some were deleted/replaced.
  // (Note: this rewrite lands *after* c2's own +30d window closes — see c2Windowed assertion.)
  const widgetRewritten =
    Array.from({ length: 10 }, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n' +
    Array.from({ length: 10 }, (_, i) => `export const rewrittenLine${i} = ${i * 100};`).join('\n') + '\n';
  fs.writeFileSync(path.join(scanRepoDir, 'widget.ts'), widgetRewritten);
  execAdd(scanRepoDir);
  const c7 = commitBackdated(scanRepoDir, 'Rewrite half of widget module', daysAgo(20));

  // Commit 8 (10d ago): human-authored, plain, final commit (also HEAD).
  fs.writeFileSync(path.join(scanRepoDir, 'human-file-3.ts'), 'export const humanConst3 = 3;\n');
  execAdd(scanRepoDir);
  const c8 = commitBackdated(scanRepoDir, 'Add third human file', daysAgo(10));

  let scanResult: Awaited<ReturnType<typeof scanCommitHistory>>;
  let byHash: Map<string, typeof scanResult.commits[number]>;

  await t.test('Pass 1: scanCommitHistory (streamed git log + classification)', async () => {
    scanResult = await scanCommitHistory({ cwd: scanRepoDir, since: '90 days ago' });

    assert.equal(scanResult.commits.length, 10, `Expected 10 commits in scan window, got ${scanResult.commits.length}`);
    assert.equal(scanResult.commits[0].commitHash, c1, 'Expected oldest-first ordering (commit 1 first)');
    assert.equal(scanResult.commits[9].commitHash, c8, 'Expected oldest-first ordering (commit 8 last)');

    byHash = new Map(scanResult.commits.map(c => [c.commitHash, c]));
    assert.equal(byHash.get(c2)!.aiTool, 'claude-code', `Expected c2 aiTool claude-code, got ${byHash.get(c2)!.aiTool}`);
    assert.equal(byHash.get(c2)!.aiToolTier, 1, `Expected c2 tier 1 (trailer-confirmed), got ${byHash.get(c2)!.aiToolTier}`);
    assert.equal(byHash.get(c4)!.aiTool, 'cursor', `Expected c4 aiTool cursor, got ${byHash.get(c4)!.aiTool}`);
    assert.equal(byHash.get(c6)!.aiTool, 'claude-code', `Expected c6 aiTool claude-code, got ${byHash.get(c6)!.aiTool}`);
    assert.equal(byHash.get(c6b)!.aiTool, 'claude-code', `Expected c6b aiTool claude-code, got ${byHash.get(c6b)!.aiTool}`);
    assert.equal(byHash.get(c1)!.aiTool, 'none', `Expected c1 (human) aiTool none, got ${byHash.get(c1)!.aiTool}`);
    assert.equal(byHash.get(c3)!.aiTool, 'none', `Expected c3 (human) aiTool none, got ${byHash.get(c3)!.aiTool}`);
    assert.equal(byHash.get(c5)!.aiTool, 'none', `Expected c5 (human) aiTool none, got ${byHash.get(c5)!.aiTool}`);
    assert.equal(byHash.get(c6c)!.aiTool, 'none', `Expected c6c (human) aiTool none, got ${byHash.get(c6c)!.aiTool}`);
    assert.equal(byHash.get(c7)!.aiTool, 'none', `Expected c7 (human) aiTool none, got ${byHash.get(c7)!.aiTool}`);
    assert.equal(byHash.get(c8)!.aiTool, 'none', `Expected c8 (human) aiTool none, got ${byHash.get(c8)!.aiTool}`);

    const aiCount = scanResult.commits.filter(c => c.aiTool !== 'none').length;
    assert.equal(aiCount, 4, `Expected 4 AI-authored commits (c2, c4, c6, c6b), got ${aiCount}`);

    assert.equal(byHash.get(c2)!.diff.totalInsertions, 20, `Expected c2 insertions 20, got ${byHash.get(c2)!.diff.totalInsertions}`);
    assert.equal(byHash.get(c2)!.parentHash, c1, 'Expected c2 parentHash to be c1');
    assert.equal(byHash.get(c1)!.parentHash, '', 'Expected c1 (root commit) to have empty parentHash');
  });

  await t.test('Pass 2: computeSurvival (HEAD-blame-once reverse attribution)', async () => {
    const touchedFiles = Array.from(new Set(scanResult.commits.flatMap(c => c.diff.files.map(f => f.path))));
    const survivalResult = await computeSurvival(touchedFiles, { cwd: scanRepoDir });

    assert.equal(survivalResult.filesSkipped, 0, `Expected no files skipped by size guards, got ${survivalResult.filesSkipped}`);

    // widget.ts (c2): half rewritten by c7 -> survival strictly between 0 and 1.
    const c2Surviving = survivalResult.survivingLines.get(c2) || 0;
    const c2Rate = survivalRateFor(c2Surviving, byHash.get(c2)!.diff.totalInsertions);
    assert.ok(c2Rate !== null, 'Expected a known survival rate for c2');
    assert.ok(c2Rate! > 0 && c2Rate! < 1, `Expected c2 survival strictly between 0 and 1, got ${c2Rate}`);

    // cursor-module.ts (c4) and claude-module-2.ts (c6): untouched since introduction -> survival == 1.
    const c4Rate = survivalRateFor(survivalResult.survivingLines.get(c4) || 0, byHash.get(c4)!.diff.totalInsertions);
    const c6Rate = survivalRateFor(survivalResult.survivingLines.get(c6) || 0, byHash.get(c6)!.diff.totalInsertions);
    assert.equal(c4Rate, 1, `Expected c4 (untouched cursor file) survival == 1, got ${c4Rate}`);
    assert.equal(c6Rate, 1, `Expected c6 (untouched claude file) survival == 1, got ${c6Rate}`);
  });

  // T1.1 — windowed 30-day survival: honest window-open/unknown semantics, never a
  // fabricated false/0.
  await t.test('computeWindowedSurvival: old rewritten commit -> measured < 1', async () => {
    const windowedInputs: WindowedCommitInput[] = scanResult.commits.map(c => ({
      commitHash: c.commitHash,
      authorDate: c.authorDate,
      insertions: c.diff.totalInsertions,
      files: c.diff.files.filter(f => !f.isBinary).map(f => f.path)
    }));

    const result = await computeWindowedSurvival(windowedInputs, { cwd: scanRepoDir });

    // c6b (38d ago): eligible (>=30d old). Its +30d boundary (~8d ago) falls *after* c6c's
    // rewrite (30d ago, 8 days later) -> the boundary-commit blame captures the rewrite,
    // giving a real measured windowed survival strictly between 0 and 1.
    const c6bWindowed = result.survival30d.get(c6b);
    assert.ok(c6bWindowed, 'Expected a survival30d verdict for c6b');
    assert.equal(c6bWindowed!.status, 'measured', `Expected c6b windowed status 'measured', got ${c6bWindowed!.status}`);
    if (c6bWindowed!.status === 'measured') {
      assert.ok(
        c6bWindowed!.rate < 1,
        `Expected c6b windowed survival < 1 (half rewritten within its 30d window), got ${c6bWindowed!.rate}`
      );
      assert.ok(c6bWindowed!.rate > 0, `Expected c6b windowed survival > 0, got ${c6bWindowed!.rate}`);
    }

    // c2 (79d ago): eligible (>=30d old). Its +30d boundary lands ~49d ago, well before c7's
    // rewrite at 20d ago, so the boundary-commit blame shows the same "not yet rewritten"
    // state as introduction -> full survival at that boundary (this is the honest windowed
    // number: c2 hadn't been touched yet within its own +30d window, even though its HEAD
    // survival is later reduced by c7's out-of-window rewrite).
    const c2Windowed = result.survival30d.get(c2);
    assert.ok(c2Windowed, 'Expected a survival30d verdict for c2');
    assert.equal(c2Windowed!.status, 'measured', `Expected c2 windowed status 'measured', got ${c2Windowed!.status}`);
    if (c2Windowed!.status === 'measured') {
      assert.equal(c2Windowed!.rate, 1, `Expected c2 windowed survival == 1 (not yet rewritten within its own window), got ${c2Windowed!.rate}`);
    }

    // c1 (80d ago, the root commit's README): also eligible and old enough that its +30d
    // boundary (~50d ago) predates any rewrite of README.md (never rewritten) -> survival 1.
    const c1Windowed = result.survival30d.get(c1);
    assert.ok(c1Windowed, 'Expected a survival30d verdict for c1');
    assert.equal(c1Windowed!.status, 'measured');
    if (c1Windowed!.status === 'measured') {
      assert.equal(c1Windowed!.rate, 1, `Expected c1 windowed survival == 1 (untouched), got ${c1Windowed!.rate}`);
    }
  });

  await t.test('computeWindowedSurvival: young commit -> window-open, never false/0', async () => {
    const windowedInputs: WindowedCommitInput[] = scanResult.commits.map(c => ({
      commitHash: c.commitHash,
      authorDate: c.authorDate,
      insertions: c.diff.totalInsertions,
      files: c.diff.files.filter(f => !f.isBinary).map(f => f.path)
    }));

    const result = await computeWindowedSurvival(windowedInputs, { cwd: scanRepoDir });

    // c8 (10d ago) and c7 (20d ago) are both younger than the 30-day window -> window-open.
    const c8Windowed = result.survival30d.get(c8);
    const c7Windowed = result.survival30d.get(c7);
    assert.ok(c8Windowed, 'Expected a survival30d verdict for c8');
    assert.ok(c7Windowed, 'Expected a survival30d verdict for c7');
    assert.equal(c8Windowed!.status, 'window-open', `Expected c8 (10d old) window-open, got ${c8Windowed!.status}`);
    assert.equal(c7Windowed!.status, 'window-open', `Expected c7 (20d old) window-open, got ${c7Windowed!.status}`);
  });

  await t.test('computeWindowedSurvival: guard-skipped file -> unknown, not fabricated 0', async () => {
    // Force the size guard to trip on every file so an otherwise-eligible old commit (c6,
    // 40d ago) cannot be measured -> must resolve to 'unknown', never a false/0 substitute.
    const windowedInputs: WindowedCommitInput[] = scanResult.commits.map(c => ({
      commitHash: c.commitHash,
      authorDate: c.authorDate,
      insertions: c.diff.totalInsertions,
      files: c.diff.files.filter(f => !f.isBinary).map(f => f.path)
    }));

    const result = await computeWindowedSurvival(windowedInputs, { cwd: scanRepoDir, maxFileBytes: 1 });

    const c6Windowed = result.survival30d.get(c6);
    assert.ok(c6Windowed, 'Expected a survival30d verdict for c6');
    assert.equal(c6Windowed!.status, 'unknown', `Expected c6 (guard-skipped) status 'unknown', got ${c6Windowed!.status}`);
  });

  await t.test('--fast semantics: Pass 1 only, caller never invokes computeSurvival', async () => {
    const fastStart = Date.now();
    const fastScanResult = await scanCommitHistory({ cwd: scanRepoDir, since: '90 days ago' });
    const fastElapsed = Date.now() - fastStart;
    assert.equal(fastScanResult.commits.length, 10, 'Fast scan should still classify all 10 commits (fast only skips Pass 2)');
    // No direct assertion possible on "blame not called" from outside computeSurvival, but the
    // CLI's --fast branch (src/index.ts runRetroScan) structurally never calls computeSurvival
    // when opts.fast is true — this call's absence is verified by inspecting that code path.
    assert.ok(fastElapsed < 5000, `Expected Pass 1 alone to be fast (<5s) on an 8-commit fixture, took ${fastElapsed}ms`);
  });

  await t.test('dedupe on second scan run', async () => {
    const sessionsFromScan = scanResult.commits.map(c => ({
      id: crypto.randomUUID(),
      version: 1,
      timestamp: c.authorDate,
      commitHash: c.commitHash,
      parentCommitHash: c.parentHash,
      captureMode: 'retro-scan' as const,
      aiTool: c.aiTool,
      aiToolConfidence: c.aiToolConfidence,
      aiToolTier: c.aiToolTier,
      branchName: 'main',
      treeHashBefore: '',
      treeHashAfter: '',
      diff: c.diff,
      changeType: c.changeType,
      changeTypeConfidence: c.changeTypeConfidence,
      testResult: null
    }));
    StorageManager.saveAllSessions(sessionsFromScan, scanRepoDir);

    const storedAfterFirstImport = await StorageManager.loadSessions(scanRepoDir);
    assert.equal(storedAfterFirstImport.length, 10, `Expected 10 sessions stored after first import, got ${storedAfterFirstImport.length}`);

    // Simulate a second `devtrace scan` run: re-scan + filter out commits already in the store.
    const rescan = await scanCommitHistory({ cwd: scanRepoDir, since: '90 days ago' });
    const existingHashes = new Set(storedAfterFirstImport.map(s => s.commitHash));
    const newOnSecondRun = rescan.commits.filter(c => !existingHashes.has(c.commitHash));
    assert.equal(newOnSecondRun.length, 0, `Expected 0 new commits on second scan (dedupe), got ${newOnSecondRun.length}`);
  });

  t.after(() => removeDir(scanRepoDir));
});

function execAdd(cwd: string): void {
  execSync('git add .', { cwd });
}
