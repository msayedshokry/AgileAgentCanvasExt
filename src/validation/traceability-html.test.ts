// ─── Unit tests: traceability panel HTML ────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { rowFlags, traceabilityHtml, trendSvg } from './traceability-html';
import type { MatrixRow } from './matrix';

const row = (over: Partial<MatrixRow>): MatrixRow =>
  ({ id: 'FR-1', title: 'Order', category: 'functional', status: '', epics: [], stories: [], tests: [], decisions: [], files: [], proven: false, ...over });

describe('traceability panel', () => {
  it('flags gaps (no stories or no tests) and failing rows', () => {
    expect(rowFlags(row({}))).toEqual({ gap: true, failing: false });
    expect(rowFlags(row({ stories: ['S-1'], tests: ['TC-1 (passed)'] }))).toEqual({ gap: false, failing: false });
    expect(rowFlags(row({ stories: ['S-1'], tests: ['TC-1 (failed)'] }))).toEqual({ gap: false, failing: true });
  });

  it('escapes artifact text, keeps a strict CSP, and shows coverage with the change since the first snapshot', () => {
    const html = traceabilityHtml({
      rows: [row({ title: '<img src=x onerror=alert(1)>', stories: ['S-1'], tests: ['TC-1 (passed)'], proven: true }), row({ id: 'FR-2', title: 'B' })],
      history: [{ date: '2026-11-01', requirements: 2, implemented: 0, tested: 0, passing: 0 }],
      nonce: 'abc', cspSource: 'vscode-resource:',
    });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain("script-src 'nonce-abc'");
    expect(html).not.toContain('unsafe-inline');
    expect(html).not.toMatch(/ style="/);
    expect(html).toContain('data-open="TC-1"');
    expect(html).toContain('Change since 2026-11-01');
    expect(html).toContain('+50 pts');
    expect(html).toContain('Gaps (1)');
  });

  it('draws the coverage trend once there are two snapshots', () => {
    const e = (date: string, passing: number) => ({ date, requirements: 4, implemented: 4, tested: 4, passing });
    expect(trendSvg([e('2026-11-01', 1)])).toBe('');
    const svg = trendSvg([e('2026-11-01', 1), e('2026-11-02', 2), e('2026-11-03', 4)]);
    expect(svg.match(/<polyline/g)).toHaveLength(3);
    expect(svg).toContain('2026-11-01 → 2026-11-03');
    expect(svg).toContain('points="0.0,47.0 160.0,32.0 320.0,2.0"');
  });
});

describe('traceability panel: opening on a filter', () => {
  const html = (filter?: 'all' | 'gaps' | 'failing') => traceabilityHtml({ rows: [row({})], nonce: 'n', cspSource: 'c', ...(filter ? { filter } : {}) });
  it('opens on the requested filter, and otherwise on the last one used', () => {
    expect(html('gaps')).toContain("show('gaps');");
    expect(html()).toContain("show((vscode.getState() || {}).filter || 'all');");
  });
  it('ignores a filter it does not know, and listens for one while open', () => {
    expect(html('nonsense' as never)).toContain("show((vscode.getState() || {}).filter || 'all');");
    expect(html()).toContain("e.data.type === 'filter'");
  });
});
