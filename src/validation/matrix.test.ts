// ─── Unit tests: traceability matrix ────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { buildMatrix, matrixToCsv, matrixToMarkdown } from './matrix';
import type { MatrixRow } from './matrix';

const state = {
  projectName: 'T',
  currentStep: 'vision',
  requirements: {
    functional: [{ id: 'FR-1', title: 'Order, fast', status: 'approved' }, { id: 'FR-2', title: 'Refund | partial' }],
    nonFunctional: [{ id: 'NFR-1', title: 'Fast' }],
    additional: [],
  },
  epics: [{
    id: 'EPIC-1', title: 'Ordering', status: 'in-progress', functionalRequirements: ['FR-1'],
    stories: [{
      id: 'S-1.1', title: 'Place order', status: 'done', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'],
      devAgentRecord: { filesModified: ['src/order.ts'] },
    }],
  }],
  testCases: [{ id: 'TC-1', title: 'Order two', status: 'passed', relatedRequirements: ['FR-1'] }],
  architecture: { decisions: [{ id: 'ADR-1', title: 'Cache', status: 'accepted', relatedRequirements: ['NFR-1'] }] },
} as unknown as BmadArtifacts;

describe('buildMatrix', () => {
  it('lists each requirement with what implements, verifies and decides it', () => {
    const rows = buildMatrix(buildProjectIndex(state));
    expect(rows.map(r => r.id)).toEqual(['FR-1', 'FR-2', 'NFR-1']);
    expect(rows[0]).toMatchObject({
      title: 'Order, fast', status: 'approved', epics: ['EPIC-1'], stories: ['S-1.1'],
      tests: ['TC-1 (passed)'], files: ['src/order.ts'],
    });
    expect(rows[1]).toMatchObject({ epics: [], stories: [], tests: [], decisions: [] });
    expect(rows[2].decisions).toEqual(['ADR-1']);
  });
});

describe('matrixToMarkdown', () => {
  it('summarises gaps, escapes pipes and shows empty cells as a dash', () => {
    const md = matrixToMarkdown(buildMatrix(buildProjectIndex(state)));
    expect(md).toContain('3 requirements · 33% implemented · 33% with test cases · 33% passing');
    expect(md).toContain('| FR-2 | Refund \\| partial |');
    expect(md).toMatch(/\| FR-2 [^\n]*\| — \| — \| — \| — \| — \|/);
  });
});

describe('matrixToCsv', () => {
  it('quotes values with commas or quotes and joins lists with semicolons', () => {
    const row: MatrixRow = {
      id: 'FR-1', title: 'Say "hi", now', category: 'functional', status: '', epics: ['E-1', 'E-2'],
      stories: [], tests: [], decisions: [], files: [], proven: false,
    };
    const lines = matrixToCsv([row]).split('\r\n');
    expect(lines[0]).toBe('Requirement,Title,Category,Status,Epics,Stories,Test cases,Decisions,Files');
    expect(lines[1]).toBe('FR-1,"Say ""hi"", now",functional,,E-1; E-2,,,,');
    expect(lines[2]).toBe('');
  });

  it('turns a cell that would run as a spreadsheet formula into text', () => {
    const row: MatrixRow = { id: 'FR-1', title: '=HYPERLINK("x")', category: '', status: '', epics: [], stories: [], tests: [], decisions: [], files: [], proven: false };
    expect(matrixToCsv([row]).split('\r\n')[1]).toBe(`FR-1,"'=HYPERLINK(""x"")",,,,,,,`);
  });
});
