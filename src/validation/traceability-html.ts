// ─── Traceability panel: HTML ───────────────────────────────────────────────
// The matrix inside VS Code: coverage numbers on top, one row per requirement,
// filters for gaps and failures, ids that open the artifact. Pure (rows in,
// HTML out) so escaping and filtering are unit-tested; the panel itself is in
// traceability-panel.ts. Styled with VS Code's theme colours only.

import type { MatrixRow } from './matrix';
import { coverageOf, percent } from './coverage';
import type { Coverage, CoverageEntry } from './coverage';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** "TC-1 (failed)" → failed; anything else is not failing. */
const FAILED = /\((fail|failed|failing)\)$/i;
const PASSED = /\((pass|passed)\)$/i;

export function rowFlags(r: MatrixRow): { gap: boolean; failing: boolean } {
  const unimplemented = r.epics.length === 0 && r.stories.length === 0;
  return { gap: unimplemented || r.tests.length === 0, failing: r.tests.some(t => FAILED.test(t)) };
}

function idButton(id: string): string {
  return `<button type="button" class="id" data-open="${esc(id)}">${esc(id)}</button>`;
}

function ids(list: readonly string[]): string {
  return list.length ? list.map(idButton).join('') : '<span class="none">—</span>';
}

function tests(list: readonly string[]): string {
  if (!list.length) return '<span class="none">—</span>';
  return list.map(t => {
    const id = t.replace(/\s*\(.*\)$/, '');
    const state = FAILED.test(t) ? 'failed' : PASSED.test(t) ? 'passed' : 'other';
    const label = /\((.*)\)$/.exec(t)?.[1] ?? '';
    return `<span class="test test--${state}">${idButton(id)}${label ? `<small>${esc(label)}</small>` : ''}</span>`;
  }).join('');
}

function meter(label: string, part: number, c: Coverage, previous?: number): string {
  const pct = percent(part, c.requirements);
  const delta = previous === undefined ? '' : pct - previous;
  const trend = delta === '' || delta === 0 ? '' : `<span class="delta ${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : ''}${delta} pts</span>`;
  return `<div class="meter" role="group" aria-label="${esc(label)}">
    <div class="meter-num">${pct}<span>%</span>${trend}</div>
    <div class="meter-bar" aria-hidden="true"><i data-pct="${pct}"></i></div>
    <div class="meter-label">${esc(label)} <span>${part} of ${c.requirements}</span></div>
  </div>`;
}

export interface TraceabilityView {
  rows: readonly MatrixRow[];
  /** Coverage history, oldest first (coverage-history.json). */
  history?: readonly CoverageEntry[];
  nonce: string;
  cspSource: string;
  /** Open on this filter (a link that asked for the gaps), instead of the last one used. */
  filter?: TraceabilityFilter;
}

export type TraceabilityFilter = 'all' | 'gaps' | 'failing';
export const TRACEABILITY_FILTERS: readonly TraceabilityFilter[] = ['all', 'gaps', 'failing'];

const CHART_POINTS = 60;
const CHART_W = 320;
const CHART_H = 64;

/** A small line chart of implemented / tested / passing % over the history (SVG, no script). */
export function trendSvg(history: readonly CoverageEntry[]): string {
  const points = history.slice(-CHART_POINTS);
  if (points.length < 2) return '';
  const x = (i: number) => (i / (points.length - 1)) * CHART_W;
  const y = (pct: number) => CHART_H - (pct / 100) * (CHART_H - 4) - 2;
  const line = (key: keyof Coverage, cls: string) => {
    const d = points.map((e, i) => `${x(i).toFixed(1)},${y(percent(e[key], e.requirements)).toFixed(1)}`).join(' ');
    return `<polyline class="${cls}" points="${d}" fill="none" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />`;
  };
  return `<figure class="trend">
    <svg viewBox="0 0 ${CHART_W} ${CHART_H}" width="${CHART_W}" height="${CHART_H}" role="img" aria-label="Coverage from ${esc(points[0].date)} to ${esc(points[points.length - 1].date)}">
      <line class="grid" x1="0" x2="${CHART_W}" y1="${y(50).toFixed(1)}" y2="${y(50).toFixed(1)}" stroke-width="1" />
      ${line('implemented', 'l-impl')}${line('tested', 'l-test')}${line('passing', 'l-pass')}
    </svg>
    <figcaption><span class="k l-impl">Implemented</span><span class="k l-test">With test cases</span><span class="k l-pass">Passing</span>
      <span class="range">${esc(points[0].date)} → ${esc(points[points.length - 1].date)}</span></figcaption>
  </figure>`;
}

export function traceabilityHtml({ rows, history = [], nonce, cspSource, filter }: TraceabilityView): string {
  const since = history[0];
  const c = coverageOf(rows);
  const was = (key: keyof Coverage) => (since ? percent(since[key], since.requirements) : undefined);
  const body = rows.map(r => {
    const { gap, failing } = rowFlags(r);
    return `<tr data-gap="${gap}" data-failing="${failing}">
      <td class="req">${idButton(r.id)}${gap ? '<span class="flag" title="Not implemented or without test cases">gap</span>' : ''}</td>
      <td>${esc(r.title) || '<span class="none">—</span>'}<div class="sub">${esc(r.category)}${r.status ? ` · ${esc(r.status)}` : ''}</div></td>
      <td>${ids([...r.epics, ...r.stories])}</td>
      <td>${tests(r.tests)}</td>
      <td>${ids(r.decisions)}</td>
      <td class="files">${r.files.length ? r.files.map(f => `<code>${esc(f)}</code>`).join('') : '<span class="none">—</span>'}</td>
    </tr>`;
  }).join('');
  const gaps = rows.filter(r => rowFlags(r).gap).length;
  const failing = rows.filter(r => rowFlags(r).failing).length;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Traceability</title>
<style nonce="${nonce}">
  :root { --gap: var(--vscode-charts-yellow, #cca700); --ok: var(--vscode-testing-iconPassed, #73c991); --bad: var(--vscode-testing-iconFailed, #f14c4c);
    --muted: var(--vscode-descriptionForeground); --line: var(--vscode-editorWidget-border, rgba(128,128,128,.25)); --ease: cubic-bezier(.2,.7,.2,1); }
  body { margin: 0; padding: 20px 24px 32px; font: 13px/1.45 var(--vscode-font-family); color: var(--vscode-editor-foreground); background: var(--vscode-editor-background); }
  header { display: grid; grid-template-columns: minmax(180px, 1.1fr) repeat(3, minmax(120px, 1fr)); gap: 28px; align-items: end; margin-bottom: 22px; }
  h1 { margin: 0; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
  .lede { font-size: 22px; font-weight: 600; letter-spacing: -.01em; margin-top: 6px; }
  .lede small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); letter-spacing: 0; margin-top: 2px; }
  .meter-num { font-size: 34px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1; letter-spacing: -.02em; }
  .meter-num > span { font-size: 16px; color: var(--muted); margin-left: 1px; }
  .delta { font-size: 11px; font-weight: 600; margin-left: 8px; vertical-align: middle; letter-spacing: 0; }
  .delta.up { color: var(--ok); } .delta.down { color: var(--bad); }
  .meter-bar { height: 3px; margin: 10px 0 6px; background: var(--line); overflow: hidden; border-radius: 2px; }
  .meter-bar i { display: block; height: 100%; transform: scaleX(0); background: var(--vscode-focusBorder); transform-origin: left; transition: transform .5s var(--ease); }
  .meter-label { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  .meter-label span { text-transform: none; letter-spacing: 0; opacity: .8; }
  nav { display: flex; gap: 6px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
  nav button { font: inherit; font-size: 12px; padding: 3px 12px; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: inherit; cursor: pointer; }
  nav button:hover { background: var(--vscode-toolbar-hoverBackground); }
  nav button[aria-pressed="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: transparent; }
  nav button:focus-visible, .id:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: 1px; }
  nav .count { margin-left: auto; color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  thead th { position: sticky; top: 0; background: var(--vscode-editor-background); text-align: left; font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); padding: 8px 10px; border-bottom: 1px solid var(--line); }
  td { padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  .req { white-space: nowrap; }
  .sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .id { font: 12px var(--vscode-editor-font-family); color: var(--vscode-textLink-foreground); background: none; border: 0; padding: 1px 3px; margin: 0 4px 2px 0; cursor: pointer; border-radius: 3px; }
  .id:hover { text-decoration: underline; }
  .flag { font-size: 10.5px; font-weight: 600; color: var(--gap); margin-left: 4px; }
  .flag::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; border: 1.5px solid var(--gap); margin-right: 4px; vertical-align: 1px; }
  .test { display: inline-flex; align-items: baseline; margin: 0 8px 2px 0; }
  .test::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--muted); opacity: .5; margin-right: 2px; align-self: center; }
  .test--passed::before { background: var(--ok); opacity: 1; } .test--failed::before { background: var(--bad); opacity: 1; }
  .test small { color: var(--muted); font-size: 11px; }
  .test--failed small { color: var(--bad); }
  .files code { display: block; font-size: 11.5px; color: var(--muted); }
  .none { color: var(--muted); opacity: .6; }
  body[data-filter="gaps"] tr[data-gap="false"], body[data-filter="failing"] tr[data-failing="false"] { display: none; }
  .empty { display: none; padding: 24px 10px; color: var(--muted); }
  .trend { margin: -6px 0 18px; width: 100%; max-width: 460px; }
  .trend svg { display: block; overflow: visible; max-width: 100%; height: auto; }
  .trend .grid { stroke: var(--line); stroke-dasharray: 2 3; }
  .trend .l-impl { stroke: var(--vscode-charts-blue, #3794ff); } .trend .l-test { stroke: var(--gap); } .trend .l-pass { stroke: var(--ok); }
  .trend figcaption { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 11px; color: var(--muted); margin-top: 4px; }
  .trend figcaption span { white-space: nowrap; }
  .trend .k::before { content: ''; display: inline-block; width: 10px; height: 2px; margin-right: 5px; vertical-align: middle; background: currentColor; }
  .trend .k.l-impl { color: var(--vscode-charts-blue, #3794ff); } .trend .k.l-test { color: var(--gap); } .trend .k.l-pass { color: var(--ok); }
  .trend .range { margin-left: auto; }
  @media (max-width: 720px) { header { grid-template-columns: 1fr 1fr; } }
  @media (prefers-reduced-motion: reduce) { .meter-bar i { transition: none; } }
</style></head>
<body data-filter="all">
<header>
  <div><h1>Traceability</h1><div class="lede">${c.requirements} requirements<small>${since ? `Change since ${esc(since.date)}` : 'Coverage is recorded once a day from now on'}</small></div></div>
  ${meter('Implemented', c.implemented, c, was('implemented'))}
  ${meter('With test cases', c.tested, c, was('tested'))}
  ${meter('Passing', c.passing, c, was('passing'))}
</header>
${trendSvg(history)}
<nav aria-label="Filter rows">
  <button type="button" data-filter="all" aria-pressed="true">All</button>
  <button type="button" data-filter="gaps" aria-pressed="false">Gaps (${gaps})</button>
  <button type="button" data-filter="failing" aria-pressed="false">Failing (${failing})</button>
  <span class="count" id="count" aria-live="polite">${rows.length} shown</span>
</nav>
<table>
  <thead><tr><th scope="col">Requirement</th><th scope="col">Title</th><th scope="col">Epics &amp; stories</th><th scope="col">Test cases</th><th scope="col">Decisions</th><th scope="col">Files</th></tr></thead>
  <tbody>${body}</tbody>
</table>
<p class="empty" id="empty">Nothing here.</p>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  // The strict CSP blocks style attributes; set the bars from here.
  document.querySelectorAll('.meter-bar i').forEach(i => { i.style.transform = 'scaleX(' + Number(i.dataset.pct) / 100 + ')'; });
  const rows = [...document.querySelectorAll('tbody tr')];
  const show = (filter) => {
    document.body.dataset.filter = filter;
    document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)));
    const n = rows.filter(r => filter === 'all' || r.dataset[filter === 'gaps' ? 'gap' : 'failing'] === 'true').length;
    document.getElementById('count').textContent = n + ' shown';
    document.getElementById('empty').style.display = n ? 'none' : 'block';
    vscode.setState({ filter });
  };
  document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button[data-filter]'); if (b) show(b.dataset.filter); });
  document.querySelector('table').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) vscode.postMessage({ type: 'open', id: b.dataset.open }); });
  // A link that opens the panel on a filter wins over the last one used, once.
  window.addEventListener('message', e => { if (e.data && e.data.type === 'filter') show(e.data.filter); });
  show(${filter && TRACEABILITY_FILTERS.includes(filter) ? `'${filter}'` : "(vscode.getState() || {}).filter || 'all'"});
</script>
</body></html>`;
}
