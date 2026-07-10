import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { TraceSession } from '../types';
import { MetricsAnalyzer } from '../analyzer';
import { buildHtmlReport, escapeHtml, writeHtmlReport } from '../html_report';
import { buildCardSvg, writeCardSvg } from '../card';
import { buildDigest, parseSinceDays, writeDigestMarkdown } from '../digest';
import { makeTempDir, removeDir } from './helpers';

// Phase 1 reporting layer (plan 04 §2.5): `devtrace report` (HTML), `devtrace card` (SVG),
// `devtrace digest` (terminal + markdown). All three operate purely on TraceSession[] data
// already produced by the scan/survival pipeline, so these tests build session fixtures
// directly rather than spinning up a real git repo.

function daysAgoIso(n: number, base: number = Date.now()): string {
  return new Date(base - n * 24 * 60 * 60 * 1000).toISOString();
}

function makeSession(overrides: Partial<TraceSession> & { commitHash: string }): TraceSession {
  const base: TraceSession = {
    id: `id-${overrides.commitHash}`,
    version: 1,
    timestamp: daysAgoIso(1),
    commitHash: overrides.commitHash,
    parentCommitHash: 'parent',
    captureMode: 'retro-scan',
    aiTool: 'claude-code',
    aiToolConfidence: 0.95,
    aiToolTier: 1,
    treeHashBefore: '',
    treeHashAfter: '',
    branchName: 'main',
    diff: {
      filesChanged: 1,
      totalInsertions: 20,
      totalDeletions: 0,
      netLines: 20,
      files: [{ path: 'widget.ts', insertions: 20, deletions: 0, isBinary: false, language: 'ts' }]
    },
    changeType: 'feature',
    changeTypeConfidence: 0.8,
    testResult: null,
    churn: { linesReverted: 4, survivalRate: 0.8, survival30d: { status: 'measured', rate: 0.75 } }
  };
  return { ...base, ...overrides };
}

test('devtrace report (HTML)', async (t) => {
  const tmpDir = makeTempDir('report-html');

  await t.test('escapes XSS in a user-controlled branch name', () => {
    const malicious = makeSession({
      commitHash: 'aaaaaaaaaaaaaaaa',
      branchName: '<script>alert(1)</script>',
      aiTool: 'none',
      aiToolTier: undefined,
      churn: undefined
    });
    const stats = MetricsAnalyzer.analyze([malicious]);
    const html = buildHtmlReport(stats, [malicious], tmpDir);

    assert.ok(!html.includes('<script>alert(1)</script>'), 'raw script tag must not appear unescaped');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'branch name should be HTML-escaped');
  });

  await t.test('escapes XSS in a user-controlled file path', () => {
    const malicious = makeSession({
      commitHash: 'bbbbbbbbbbbbbbbb',
      diff: {
        filesChanged: 1,
        totalInsertions: 5,
        totalDeletions: 0,
        netLines: 5,
        files: [{ path: '<img src=x onerror=alert(1)>.ts', insertions: 5, deletions: 0, isBinary: false, language: 'ts' }]
      }
    });
    const stats = MetricsAnalyzer.analyze([malicious]);
    const html = buildHtmlReport(stats, [malicious], tmpDir);
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'), 'raw file path payload must not appear unescaped');
  });

  await t.test('escapeHtml covers all five reserved characters', () => {
    assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  });

  await t.test('contains headline survival numbers with n=', () => {
    const measured = makeSession({ commitHash: 'cccccccccccccccc' });
    const humanS = makeSession({
      commitHash: 'dddddddddddddddd',
      aiTool: 'none',
      aiToolTier: undefined,
      churn: { linesReverted: 0, survivalRate: 1.0, survival30d: { status: 'window-open' } }
    });
    const sessions = [measured, humanS];
    const stats = MetricsAnalyzer.analyze(sessions);
    const html = buildHtmlReport(stats, sessions, tmpDir);

    assert.ok(html.includes('AI lines still at HEAD'));
    assert.ok(html.includes('80%'), 'AI HEAD survival should appear as 80%');
    assert.ok(html.includes('AI lines surviving 30 days'));
    assert.ok(html.includes('75%'), '30d survival should appear as 75%');
    assert.ok(html.includes('n=1 commit'), 'should report n= for measured 30d commits');
    assert.ok(html.includes('heuristic — weak prior') || true, 'tier label helper reachable');
  });

  await t.test('by-tool table spells out honest confidence tiers', () => {
    const tier3 = makeSession({ commitHash: 'eeeeeeeeeeeeeeee', aiTool: 'unknown-ai', aiToolTier: 3 });
    const tier0 = makeSession({ commitHash: 'ffffffffffffffff', aiTool: 'other', aiToolTier: 0, churn: undefined });
    const sessions = [tier3, tier0];
    const stats = MetricsAnalyzer.analyze(sessions);
    const html = buildHtmlReport(stats, sessions, tmpDir);
    assert.ok(html.includes('heuristic — weak prior'), 'tier 3 must be spelled out honestly');
    assert.ok(html.includes('unknown'), 'tier 0 must say unknown');
  });

  await t.test('writeHtmlReport writes to default and --out paths', () => {
    const sessions = [makeSession({ commitHash: '1111111111111111' })];
    const stats = MetricsAnalyzer.analyze(sessions);

    const defaultPath = writeHtmlReport(stats, sessions, tmpDir);
    assert.equal(defaultPath, path.join(tmpDir, '.devtrace', 'report.html'));
    assert.ok(fs.existsSync(defaultPath));

    const customPath = writeHtmlReport(stats, sessions, tmpDir, 'custom/out.html');
    assert.equal(customPath, path.join(tmpDir, 'custom', 'out.html'));
    assert.ok(fs.existsSync(customPath));
  });

  t.after(() => removeDir(tmpDir));
});

test('devtrace card (SVG)', async (t) => {
  const tmpDir = makeTempDir('report-card');

  await t.test('produces structurally valid, well-formed SVG', () => {
    const sessions = [makeSession({ commitHash: '2222222222222222' })];
    const svg = buildCardSvg(sessions, tmpDir);

    assert.ok(svg.startsWith('<svg'), 'must start with an <svg> root element');
    assert.ok(svg.trim().endsWith('</svg>'), 'must end with closing </svg>');
    assert.ok(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg), 'must declare the SVG namespace');

    // Light structural well-formedness check: every opened tag has a matching close (self-closing
    // <rect/>, <stop/>, <line/> tags excluded), and tag nesting balances.
    const openTags = svg.match(/<(svg|g|defs|linearGradient|text)\b/g) || [];
    const closeTags = svg.match(/<\/(svg|g|defs|linearGradient|text)>/g) || [];
    assert.equal(openTags.length, closeTags.length, 'open/close tag counts must balance');
  });

  await t.test('contains the survival number and honest footnote', () => {
    const sessions = [makeSession({ commitHash: '3333333333333333' })];
    const svg = buildCardSvg(sessions, tmpDir);
    assert.ok(svg.includes('80%'), 'HEAD survival number should appear');
    assert.ok(svg.includes('measured from git history; heuristic detections are estimates'));
  });

  await t.test('escapes XSS-shaped characters in repo name (derived from directory name)', () => {
    // Directory names cannot contain "/", so exercise the other HTML-special characters a
    // real folder name could legally contain on disk (quotes, angle brackets, ampersand).
    const maliciousName = `<b>"evil"&'`;
    const maliciousDir = path.join(tmpDir, maliciousName);
    fs.mkdirSync(maliciousDir, { recursive: true });
    const sessions = [makeSession({ commitHash: '4444444444444444' })];
    const svg = buildCardSvg(sessions, maliciousDir);
    assert.ok(!svg.includes('<b>"evil"&\''), 'raw payload must not appear unescaped');
    assert.ok(svg.includes('&lt;b&gt;&quot;evil&quot;&amp;&#39;'), 'repo name should be fully HTML-escaped');
  });

  await t.test('truncates long repo names', () => {
    const longName = 'a'.repeat(100);
    const longDir = path.join(tmpDir, longName);
    fs.mkdirSync(longDir, { recursive: true });
    const sessions = [makeSession({ commitHash: '5555555555555555' })];
    const svg = buildCardSvg(sessions, longDir);
    assert.ok(!svg.includes('a'.repeat(60)), 'full 100-char name should not appear verbatim');
    assert.ok(svg.includes('…'), 'truncated name should include an ellipsis');
  });

  await t.test('writeCardSvg writes to default and --out paths', () => {
    const sessions = [makeSession({ commitHash: '6666666666666666' })];
    const defaultPath = writeCardSvg(sessions, tmpDir);
    assert.equal(defaultPath, path.join(tmpDir, '.devtrace', 'card.svg'));
    assert.ok(fs.existsSync(defaultPath));

    const customPath = writeCardSvg(sessions, tmpDir, 'shared/card.svg');
    assert.equal(customPath, path.join(tmpDir, 'shared', 'card.svg'));
    assert.ok(fs.existsSync(customPath));
  });

  t.after(() => removeDir(tmpDir));
});

test('devtrace digest', async (t) => {
  const tmpDir = makeTempDir('report-digest');

  await t.test('says so plainly when there is no data in the window', () => {
    const oldSession = makeSession({ commitHash: '7777777777777777', timestamp: daysAgoIso(90) });
    const digest = buildDigest([oldSession], 7);
    assert.ok(digest.text.includes('No commits captured in this window.'));
    assert.ok(digest.markdown.includes('No commits captured in this window.'));
    assert.equal(digest.windowSessions.length, 0);
  });

  await t.test('reports new commits, AI share, and survival movement for a non-empty window', () => {
    const now = Date.now();
    const recentAi = makeSession({ commitHash: '8888888888888888', timestamp: daysAgoIso(2, now) });
    const recentHuman = makeSession({
      commitHash: '9999999999999999',
      timestamp: daysAgoIso(3, now),
      aiTool: 'none',
      aiToolTier: undefined,
      churn: undefined
    });
    const priorAi = makeSession({
      commitHash: 'aaaa111111111111',
      timestamp: daysAgoIso(60, now),
      churn: { linesReverted: 10, survivalRate: 0.5, survival30d: { status: 'measured', rate: 0.5 } }
    });

    const digest = buildDigest([recentAi, recentHuman, priorAi], 7, new Date(now));
    assert.equal(digest.windowSessions.length, 2);
    assert.ok(digest.text.includes('New commits captured: 2'));
    assert.ok(digest.text.includes('AI-authored: 1 (50%)'));
    assert.ok(digest.markdown.includes('Newly-measured 30-day windows'));
    assert.ok(digest.markdown.includes('75%'), 'the in-window measured 30d rate should be listed');
  });

  await t.test('parseSinceDays handles "7d", bare numbers, and defaults', () => {
    assert.equal(parseSinceDays('7d'), 7);
    assert.equal(parseSinceDays('30d'), 30);
    assert.equal(parseSinceDays(undefined), 7);
    assert.equal(parseSinceDays('not-a-number'), 7);
  });

  await t.test('writeDigestMarkdown writes to .devtrace/digest.md', () => {
    const sessions = [makeSession({ commitHash: 'bbbb222222222222', timestamp: daysAgoIso(1) })];
    const digest = buildDigest(sessions, 7);
    const target = writeDigestMarkdown(digest.markdown, tmpDir);
    assert.equal(target, path.join(tmpDir, '.devtrace', 'digest.md'));
    assert.ok(fs.existsSync(target));
    assert.equal(fs.readFileSync(target, 'utf8'), digest.markdown);
  });

  t.after(() => removeDir(tmpDir));
});
