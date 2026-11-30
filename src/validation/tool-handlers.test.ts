// ─── Unit tests: validation tool handlers (LM tools + CLI share these) ──────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { runQueryTool, runTraceTool, runValidateTool } from './tool-handlers';

const state = {
  projectName: 'T',
  currentStep: 'vision',
  requirements: {
    functional: [{ id: 'FR-1', title: 'Order' }, { id: 'FR-2', title: 'Refund' }],
    nonFunctional: [],
    additional: [],
  },
  epics: [{
    id: 'EPIC-1', title: 'Ordering', status: 'draft', functionalRequirements: ['FR-1'],
    stories: [{ id: 'S-1.1', title: 'Place order', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] }],
  }],
  testCases: [{ id: 'TC-1', title: 'Order two products', status: 'passed', relatedRequirements: ['FR-1'] }],
} as unknown as BmadArtifacts;

describe('runValidateTool', () => {
  it('returns ok, counts, and findings with hints', () => {
    const out = runValidateTool(state, {});
    expect(out.ok).toBe(true);
    expect(out.counts).toEqual({ error: 1, warning: 2 });
    expect(out.clean).toBe(false);
    expect(out.findings[0]).toMatchObject({ severity: 'error', ruleId: 'status-order', artifactId: 'S-1.1' });
    expect(out.findings.every(f => f.hint)).toBe(true);
  });

  it('filters by severity and rule', () => {
    expect(runValidateTool(state, { severity: 'error' }).findings.map(f => f.ruleId)).toEqual(['status-order']);
    expect(runValidateTool(state, { rule: 'unverified-requirement' }).findings.map(f => f.artifactId)).toEqual(['FR-2']);
  });

  it('caps the number of findings returned but keeps full counts', () => {
    const out = runValidateTool(state, { limit: 1 });
    expect(out.findings).toHaveLength(1);
    expect(out.truncated).toBe(true);
    expect(out.counts).toEqual({ error: 1, warning: 2 });
  });
});

describe('runTraceTool', () => {
  it('returns rows for a known id', () => {
    const out = runTraceTool(state, { id: 'FR-1' });
    expect(out).toMatchObject({ ok: true, id: 'FR-1' });
    expect(out.ok && out.rows.map(r => r.id)).toEqual(['EPIC-1', 'S-1.1', 'TC-1']);
  });

  it('reports an unknown id', () => {
    expect(runTraceTool(state, { id: 'NOPE' })).toEqual({ ok: false, reason: 'not_found', message: `Nothing has id "NOPE", and no story's code includes a file by that path` });
  });

  it('requires an id', () => {
    expect(runTraceTool(state, { id: '' })).toMatchObject({ ok: false, reason: 'missing_id' });
  });
});

describe('runQueryTool', () => {
  it('answers the named gap queries', () => {
    expect(runQueryTool(state, { name: 'unverified-requirements' })).toMatchObject({ ok: true, rows: [{ id: 'FR-2' }] });
    expect(runQueryTool(state, { name: 'unimplemented-requirements' })).toMatchObject({ ok: true, rows: [{ id: 'FR-2' }] });
  });

  it('answers next-up with ranked work, optionally for one role', () => {
    const all = runQueryTool(state, { name: 'next-up' });
    expect(all).toMatchObject({ ok: true, name: 'next-up' });
    expect(all.ok && all.rows.map(r => `${'rank' in r ? r.rank : ''} ${r.id}`)).toEqual(['1 S-1.1', '3 FR-2', '7 FR-2']);
    const tester = runQueryTool(state, { name: 'next-up', role: 'tester' });
    expect(tester.ok && tester.rows.map(r => r.id)).toEqual(['FR-2']);
  });

  it('rejects an unknown role', () => {
    expect(runQueryTool(state, { name: 'next-up', role: 'janitor' })).toEqual({
      ok: false, reason: 'unknown_role', message: 'Unknown role "janitor". Use one of: analyst, pm, architect, tester, dev, reviewer',
    });
  });

  it('rejects an unknown query name and lists the valid ones', () => {
    expect(runQueryTool(state, { name: 'everything' })).toEqual({
      ok: false, reason: 'unknown_query',
      message: 'Unknown query "everything". Use one of: next-up, unverified-requirements, unproven-requirements, unimplemented-requirements',
    });
  });
});
