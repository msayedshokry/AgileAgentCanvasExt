// ─── Unit tests: traceability panel HTML ────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { rowFlags, traceabilityHtml } from './traceability-html';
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
      since: { date: '2026-11-01', requirements: 2, implemented: 0, tested: 0, passing: 0 },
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
});
