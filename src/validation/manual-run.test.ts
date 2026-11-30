// ─── Unit tests: Record Test Run (manual testing) ───────────────────────────

import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));
vi.mock('./vscode-config', () => ({ localProjectFolder: () => null }));

import type { BmadArtifacts } from '../types';
import { manualRunChanges, parseEvidence } from './manual-run';
import { readRunHistory } from './test-results';
import { validateProject } from './validate';

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order', description: 'Place an order' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [] }],
  testCases: [{ id: 'TC-1', title: 'Order by hand', status: 'draft', relatedRequirements: ['FR-1'], runHistory: [{ status: 'failed', at: '2026-11-01T00:00:00.000Z' }] }],
} as unknown as BmadArtifacts;
const store = { getState: () => state };
const AT = new Date('2026-11-30T12:00:00Z');

describe('manual test runs', () => {
  it('records the result like an import, with who ran it, the note and evidence', () => {
    const changes = manualRunChanges(store, 'TC-1', { status: 'passed', by: 'Ada', note: '  tried on Firefox ', evidence: ['shots/order.png'] }, AT)!;
    expect(changes.status).toBe('passed');
    const meta = changes.metadata as { lastRunAt: string; runHistory: unknown; verifiedAgainst: Record<string, string> };
    expect(meta.lastRunAt).toBe('2026-11-30T12:00:00.000Z');
    expect(readRunHistory(meta.runHistory).at(-1)).toEqual({
      status: 'passed', at: '2026-11-30T12:00:00.000Z', manual: true, by: 'Ada', note: 'tried on Firefox', evidence: ['shots/order.png'],
    });
    expect(Object.keys(meta.verifiedAgainst)).toEqual(['FR-1']);
  });

  it('counts as proof once saved, and refuses anything that is not a test case', () => {
    const changes = manualRunChanges(store, 'TC-1', { status: 'passed', by: 'Ada' }, AT)!;
    const after = { ...state, testCases: [{ ...state.testCases![0], status: changes.status, ...(changes.metadata as object) }] } as BmadArtifacts;
    expect(validateProject(after, {}).findings.map(f => f.ruleId)).not.toContain('unproven-requirement');
    expect(manualRunChanges(store, 'FR-1', { status: 'passed', by: 'Ada' }, AT)).toBeNull();
  });

  it('splits evidence on commas and new lines', () => {
    expect(parseEvidence(' a.png, https://x/y \n\n log.txt ')).toEqual(['a.png', 'https://x/y', 'log.txt']);
    expect(parseEvidence(undefined)).toEqual([]);
  });
});
