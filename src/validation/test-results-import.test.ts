// ─── Unit tests: importing test results into the store ──────────────────────

import { describe, it, expect, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, string>());
vi.mock('vscode', () => ({
  workspace: { fs: { readFile: async (uri: { fsPath: string }) => new TextEncoder().encode(files.get(uri.fsPath) ?? '') } },
}));

import { describeImport, importResults } from './test-results-import';
import type { ArtifactStore } from '../state/artifact-store';

describe('importResults', () => {
  it('sets matched test cases to passed or failed with the run time, through the store', async () => {
    files.set('/r/a.xml', '<testsuite><testcase name="TC-1 ok"/><testcase name="TC-2 bad"><failure/></testcase><testcase name="other"/></testsuite>');
    const updates: Array<[string, string, unknown]> = [];
    const store = {
      getState: () => ({ testCases: [{ id: 'TC-1', title: 'a' }, { id: 'TC-2', title: 'b' }, { id: 'TC-3', title: 'c' }] }),
      // One batch, saved once (not one save per test case).
      updateArtifactRecords: async (batch: Array<{ type: string; id: string; changes: unknown }>) => {
        batches++;
        for (const u of batch) updates.push([u.type, u.id, u.changes]);
        return batch.length;
      },
    } as unknown as ArtifactStore;
    let batches = 0;
    const summary = await importResults(store, [{ fsPath: '/r/a.xml' } as never], () => new Date('2026-11-30T10:00:00Z'));
    expect(summary).toEqual({ results: 3, updated: 2, passed: 1, failed: 1, unmatched: 1 });
    expect(updates).toEqual([
      ['test-case', 'TC-1', { status: 'passed', metadata: { lastRunAt: '2026-11-30T10:00:00.000Z', runHistory: [{ status: 'passed', at: '2026-11-30T10:00:00.000Z' }] } }],
      ['test-case', 'TC-2', { status: 'failed', metadata: { lastRunAt: '2026-11-30T10:00:00.000Z', runHistory: [{ status: 'failed', at: '2026-11-30T10:00:00.000Z' }] } }],
    ]);
    expect(batches).toBe(1);
    expect(describeImport(summary)).toBe('2 test cases updated (1 passed, 1 failed) from 3 test results; 1 named no test case.');
  });

  it('says so when a report has no results', () => {
    expect(describeImport({ results: 0, updated: 0, passed: 0, failed: 0, unmatched: 0 })).toBe('No test results found in the report.');
  });
});
