// ─── Unit tests: validation actions for agents ──────────────────────────────

import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';

const files = vi.hoisted(() => new Map<string, string>());
vi.mock('vscode', () => ({
  Uri: { file: (p: string) => ({ fsPath: p }) },
  workspace: { fs: { readFile: async (u: { fsPath: string }) => {
    const text = files.get(u.fsPath);
    if (text === undefined) throw new Error('ENOENT');
    return new TextEncoder().encode(text);
  } } },
}));

import { runApplyFixTool, runImportResultsTool } from './action-tools';
import type { ArtifactStore } from '../state/artifact-store';
import { buildProjectIndex } from './project-index';
import type { BmadArtifacts } from '../types';

const ac = [{ id: 'AC-1' }];

function fakeStore(state: BmadArtifacts) {
  const updates: Array<[string, string, unknown]> = [];
  const store = {
    getState: () => state,
    findArtifactById: (id: string) => buildProjectIndex(state).lookup(id),
    updateArtifact: async (type: string, id: string, changes: unknown) => { updates.push([type, id, changes]); },
    updateArtifactRecords: async (batch: Array<{ type: string; id: string; changes: unknown }>) => {
      for (const u of batch) updates.push([u.type, u.id, u.changes]);
      return batch.length;
    },
  } as unknown as ArtifactStore;
  return { store, updates };
}

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'A' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
    { id: 'S-1.1', title: 'S', status: 'draft', acceptanceCriteria: ac, requirementRefs: ['FR-1', 'FR-8', 'FR-9'] },
  ] }],
  testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
} as unknown as BmadArtifacts;

describe('runApplyFixTool', () => {
  it('applies the fix for one finding, asking for target when there are several', async () => {
    const { store, updates } = fakeStore(state);
    expect(await runApplyFixTool(store, { ruleId: 'dangling-reference', artifactId: 'S-1.1' })).toMatchObject({ ok: false, reason: 'ambiguous' });
    expect(await runApplyFixTool(store, { ruleId: 'dangling-reference', artifactId: 'S-1.1', target: 'FR-9' }))
      .toEqual({ ok: true, applied: 'Remove the reference to FR-9 from S-1.1' });
    expect(updates).toEqual([['story', 'S-1.1', { requirementRefs: ['FR-1', 'FR-8'] }]]);
  });

  it('refuses missing input, unknown findings and rules without an automatic fix', async () => {
    const { store, updates } = fakeStore(state);
    expect(await runApplyFixTool(store, {})).toMatchObject({ ok: false, reason: 'missing_input' });
    expect(await runApplyFixTool(store, { ruleId: 'dangling-reference', artifactId: 'S-9' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(await runApplyFixTool(store, { ruleId: 'stale-test-result', artifactId: 'TC-1' })).toMatchObject({ ok: false, reason: 'not_found' });
    expect(updates).toEqual([]);
  });

  it('creates a draft test case for an untested requirement', async () => {
    const noTests = { ...state, testCases: [] } as unknown as BmadArtifacts;
    const { store, updates } = fakeStore(noTests);
    (store as unknown as { createTestCase: () => { id: string } }).createTestCase = () => ({ id: 'TC-5' });
    expect(await runApplyFixTool(store, { ruleId: 'unverified-requirement', artifactId: 'FR-1' }))
      .toEqual({ ok: true, applied: 'Created draft test case TC-5 for FR-1' });
    expect(updates).toEqual([['test-case', 'TC-5', { title: 'Verify A', status: 'draft', metadata: { relatedRequirements: ['FR-1'] } }]]);
  });
});

describe('runImportResultsTool', () => {
  const root = path.resolve('/ws');

  it('imports reports inside the workspace', async () => {
    files.set(path.join(root, 'reports', 'junit.xml'), '<testcase name="TC-1 works"><failure/></testcase>');
    const { store, updates } = fakeStore(state);
    const out = await runImportResultsTool(store, root, { paths: ['reports/junit.xml'] });
    expect(out).toMatchObject({ ok: true, updated: 1, failed: 1 });
    expect(updates[0]).toMatchObject(['test-case', 'TC-1', { status: 'failed' }]);
  });

  it('refuses paths outside the workspace, missing paths and unreadable files', async () => {
    const { store } = fakeStore(state);
    expect(await runImportResultsTool(store, root, { paths: ['../secrets.xml'] })).toMatchObject({ ok: false, reason: 'outside_workspace' });
    expect(await runImportResultsTool(store, root, { paths: [] })).toMatchObject({ ok: false, reason: 'missing_paths' });
    expect(await runImportResultsTool(store, root, { paths: ['nope.xml'] })).toMatchObject({ ok: false, reason: 'read_failed' });
    expect(await runImportResultsTool(store, null, { paths: ['a.xml'] })).toMatchObject({ ok: false, reason: 'no_workspace' });
  });
});
