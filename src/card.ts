import * as fs from 'fs';
import * as path from 'path';
import { Survival30d, TraceSession } from './types';
import { ConfigManager } from './config';
import { escapeHtml } from './html_report';

const CARD_WIDTH = 800;
const CARD_HEIGHT = 418;

/** Truncates a display string to a max length, appending an ellipsis if cut. */
function truncate(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  return `${input.slice(0, Math.max(0, maxLen - 1))}…`;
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

function weightedSurvival30d(sessions: TraceSession[]): { rate: number; n: number } | null {
  const measured = sessions
    .map(s => s.churn?.survival30d)
    .filter((v): v is Extract<Survival30d, { status: 'measured' }> => v !== undefined && v.status === 'measured');
  if (measured.length === 0) return null;
  const rate = measured.reduce((sum, v) => sum + v.rate, 0) / measured.length;
  return { rate, n: measured.length };
}

/** Builds the shareable SVG scorecard content (dark theme, ~800x418 social-card ratio). */
export function buildCardSvg(sessions: TraceSession[], projectDir: string): string {
  const repoName = truncate(path.basename(projectDir), 40);
  const aiSessions = sessions.filter((s: TraceSession) => s.aiTool !== 'none');
  const total = sessions.length;
  const aiSharePct = total > 0 ? Math.round((aiSessions.length / total) * 100) : 0;

  const headSurvival = weightedSurvivalRate(aiSessions);
  const w30 = weightedSurvival30d(aiSessions);

  let periodLabel = 'no commits recorded';
  if (total > 0) {
    const dates = sessions.map((s: TraceSession) => s.timestamp.substring(0, 10)).sort();
    const first = dates[0];
    const last = dates[dates.length - 1];
    periodLabel = first === last ? first : `${first} → ${last}`;
  }

  const survivalHeadText = headSurvival === null ? 'unknown' : `${(headSurvival * 100).toFixed(0)}%`;
  const survival30Text = w30 ? `${(w30.rate * 100).toFixed(0)}% (n=${w30.n})` : 'window open / unknown';

  const esc = (s: string) => escapeHtml(s);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" role="img" aria-label="DevTrace scorecard for ${esc(repoName)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e1b4b"/>
    </linearGradient>
  </defs>
  <rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#bg)"/>
  <rect x="1" y="1" width="${CARD_WIDTH - 2}" height="${CARD_HEIGHT - 2}" fill="none" stroke="#334155" stroke-width="2" rx="16"/>

  <text x="48" y="72" fill="#e2e8f0" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="700">${esc(repoName)}</text>
  <text x="48" y="100" fill="#94a3b8" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="16">${esc(periodLabel)}</text>

  <g transform="translate(48, 140)">
    <text x="0" y="0" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13" letter-spacing="1">AI COMMIT SHARE</text>
    <text x="0" y="52" fill="#22d3ee" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="48" font-weight="700">${aiSharePct}%</text>
    <text x="0" y="76" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13">${aiSessions.length} of ${total} commit(s)</text>
  </g>

  <g transform="translate(300, 140)">
    <text x="0" y="0" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13" letter-spacing="1">SURVIVAL (HEAD)</text>
    <text x="0" y="52" fill="#a78bfa" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="48" font-weight="700">${esc(survivalHeadText)}</text>
    <text x="0" y="76" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13">AI-authored lines still present</text>
  </g>

  <g transform="translate(552, 140)">
    <text x="0" y="0" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13" letter-spacing="1">SURVIVAL (30D)</text>
    <text x="0" y="52" fill="#34d399" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="30" font-weight="700">${esc(survival30Text)}</text>
    <text x="0" y="76" fill="#64748b" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13">windowed at commit+30d</text>
  </g>

  <line x1="48" y1="330" x2="${CARD_WIDTH - 48}" y2="330" stroke="#334155" stroke-width="1"/>
  <text x="48" y="360" fill="#475569" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="13">measured from git history; heuristic detections are estimates</text>
  <text x="48" y="384" fill="#334155" font-family="-apple-system, Helvetica, Arial, sans-serif" font-size="12">DevTrace</text>
</svg>
`;
}

/** Writes the SVG scorecard to disk and returns the absolute path. */
export function writeCardSvg(sessions: TraceSession[], projectDir: string, outPath?: string): string {
  const config = ConfigManager.loadConfig(projectDir);
  const target = outPath
    ? path.resolve(projectDir, outPath)
    : path.join(projectDir, config.storageDir, 'card.svg');

  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const svg = buildCardSvg(sessions, projectDir);
  fs.writeFileSync(target, svg, 'utf8');
  return target;
}
