import * as fs from 'fs';
import * as path from 'path';
import { Survival30d, TraceSession } from './types';
import { ConfigManager } from './config';
import { toolLabel } from './html_report';

export interface DigestResult {
  markdown: string;
  text: string;
  windowSessions: TraceSession[];
}

function weightedSurvivalRate(sessions: TraceSession[]): number | null {
  let totalInsertions = 0;
  let totalSurviving = 0;
  let anyKnown = false;
  for (const s of sessions) {
    if (!s.churn || s.diff.totalInsertions <= 0) continue;
    anyKnown = true;
    totalInsertions += s.diff.totalInsertions;
    totalSurviving += s.diff.totalInsertions * s.churn.survivalRate;
  }
  if (!anyKnown || totalInsertions === 0) return null;
  return totalSurviving / totalInsertions;
}

/** Parses `--since <n>d` style args into a day count. Defaults to 7. */
export function parseSinceDays(sinceArg: string | undefined): number {
  if (!sinceArg) return 7;
  const m = /^(\d+)d$/.exec(sinceArg);
  if (m) return parseInt(m[1], 10);
  const n = parseInt(sinceArg, 10);
  return Number.isFinite(n) && n > 0 ? n : 7;
}

/**
 * Builds the terminal + markdown digest for the last N days: new commits captured, AI share,
 * survival movements, and newly-measured 30-day windows. Honest "no data" when the window is empty.
 */
export function buildDigest(sessions: TraceSession[], days: number, now: Date = new Date()): DigestResult {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const windowSessions = sessions.filter(s => {
    const t = new Date(s.timestamp);
    return !isNaN(t.getTime()) && t >= cutoff && t <= now;
  });

  const lines: string[] = [];
  const md: string[] = [];

  const header = `DevTrace digest — last ${days} day${days === 1 ? '' : 's'}`;
  lines.push(header);
  lines.push('='.repeat(header.length));
  md.push(`# ${header}`, '');
  md.push(`_Generated ${now.toISOString()}_`, '');

  if (windowSessions.length === 0) {
    const msg = 'No commits captured in this window.';
    lines.push('', msg);
    md.push(msg, '');
    return { markdown: md.join('\n'), text: lines.join('\n'), windowSessions };
  }

  const aiSessions = windowSessions.filter(s => s.aiTool !== 'none');
  const humanSessions = windowSessions.filter(s => s.aiTool === 'none');
  const aiSharePct = ((aiSessions.length / windowSessions.length) * 100).toFixed(0);

  lines.push('', `New commits captured: ${windowSessions.length}`);
  lines.push(`  AI-authored: ${aiSessions.length} (${aiSharePct}%)`);
  lines.push(`  Human-authored: ${humanSessions.length}`);

  md.push(`## New commits captured`, '');
  md.push(`- Total: ${windowSessions.length}`);
  md.push(`- AI-authored: ${aiSessions.length} (${aiSharePct}%)`);
  md.push(`- Human-authored: ${humanSessions.length}`, '');

  // By-tool breakdown within the window
  const byTool = new Map<string, TraceSession[]>();
  for (const s of aiSessions) {
    if (!byTool.has(s.aiTool)) byTool.set(s.aiTool, []);
    byTool.get(s.aiTool)!.push(s);
  }
  if (byTool.size > 0) {
    lines.push('', 'By tool:');
    md.push(`## By tool`, '');
    for (const [tool, toolSessions] of byTool.entries()) {
      const rate = weightedSurvivalRate(toolSessions);
      const rateText = rate === null ? 'unknown' : `${(rate * 100).toFixed(0)}%`;
      lines.push(`  ${toolLabel(tool as TraceSession['aiTool'])}: ${toolSessions.length} commit(s), survival ${rateText}`);
      md.push(`- **${toolLabel(tool as TraceSession['aiTool'])}**: ${toolSessions.length} commit(s), survival ${rateText}`);
    }
    md.push('');
  }

  // Survival movement: compare AI survival rate of window commits vs. the rest of history.
  const restSessions = sessions.filter(s => !windowSessions.includes(s) && s.aiTool !== 'none');
  const windowAiSurvival = weightedSurvivalRate(aiSessions);
  const restAiSurvival = weightedSurvivalRate(restSessions);

  lines.push('', 'Survival movement:');
  md.push(`## Survival movement`, '');
  if (windowAiSurvival === null) {
    lines.push('  AI survival (this window): unknown (no churn data yet)');
    md.push(`- AI survival (this window): unknown (no churn data yet)`);
  } else {
    lines.push(`  AI survival (this window): ${(windowAiSurvival * 100).toFixed(0)}%`);
    md.push(`- AI survival (this window): ${(windowAiSurvival * 100).toFixed(0)}%`);
  }
  if (restAiSurvival === null) {
    lines.push('  AI survival (prior history): unknown (no baseline yet)');
    md.push(`- AI survival (prior history): unknown (no baseline yet)`);
  } else {
    lines.push(`  AI survival (prior history): ${(restAiSurvival * 100).toFixed(0)}%`);
    md.push(`- AI survival (prior history): ${(restAiSurvival * 100).toFixed(0)}%`);
  }
  if (windowAiSurvival !== null && restAiSurvival !== null) {
    const delta = (windowAiSurvival - restAiSurvival) * 100;
    const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
    lines.push(`  Movement: ${dir} ${Math.abs(delta).toFixed(0)}pp`);
    md.push(`- Movement: ${dir} ${Math.abs(delta).toFixed(0)}pp`);
  }
  md.push('');

  // Newly-measured 30-day windows: sessions whose survival30d is 'measured' AND whose
  // originating commit falls in-window OR whose measurement crossed into 'measured' recently.
  // We only have current state (no history of prior digest runs), so we report commits in the
  // window that now have a measured 30d verdict — an honest proxy for "newly measured."
  const newlyMeasured = windowSessions.filter(s => s.churn?.survival30d?.status === 'measured');
  lines.push('', `Newly-measured 30-day windows: ${newlyMeasured.length}`);
  md.push(`## Newly-measured 30-day windows`, '');
  if (newlyMeasured.length === 0) {
    lines.push('  None this window.');
    md.push('None this window.');
  } else {
    md.push(`| Commit | Date | Tool | Survival (30d) |`);
    md.push(`| :--- | :--- | :--- | :---: |`);
    for (const s of newlyMeasured) {
      const w = s.churn!.survival30d as Extract<Survival30d, { status: 'measured' }>;
      const hash = s.commitHash.substring(0, 8);
      const date = s.timestamp.substring(0, 10);
      lines.push(`  ${hash}  ${date}  ${toolLabel(s.aiTool)}  ${(w.rate * 100).toFixed(0)}%`);
      md.push(`| \`${hash}\` | ${date} | ${toolLabel(s.aiTool)} | ${(w.rate * 100).toFixed(0)}% |`);
    }
  }
  md.push('');

  return { markdown: md.join('\n'), text: lines.join('\n'), windowSessions };
}

/** Writes the digest markdown to `.devtrace/digest.md` and returns the absolute path. */
export function writeDigestMarkdown(markdown: string, projectDir: string): string {
  const config = ConfigManager.loadConfig(projectDir);
  const storageDir = path.join(projectDir, config.storageDir);
  if (!fs.existsSync(storageDir)) {
    fs.mkdirSync(storageDir, { recursive: true });
  }
  const target = path.join(storageDir, 'digest.md');
  fs.writeFileSync(target, markdown, 'utf8');
  return target;
}
