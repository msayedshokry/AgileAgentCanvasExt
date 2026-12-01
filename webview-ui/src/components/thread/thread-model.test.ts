/**
 * Tests for thread-model.ts — a card's thread and the project home.
 */
import { describe, it, expect } from 'vitest';
import { buildFilteredHome, buildHome, buildThread, nextUpRoles, statusKind, subtree } from './thread-model';
import type { Artifact } from '../../types';

function art(id: string, type: Artifact['type'], parentId?: string, extra: Partial<Artifact> = {}): Artifact {
  return {
    id, type, title: `Title ${id}`, parentId, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, dependencies: [], metadata: {},
    ...extra,
  };
}

const project = (): Artifact[] => [
  art('vision', 'vision', undefined, { title: 'TaskFlow', description: 'Help teams stay in flow.' }),
  art('prd', 'prd', 'vision'),
  art('FR-1', 'requirement', 'prd'),
  art('E-1', 'epic', 'FR-1', { status: 'in-progress' }),
  art('E-2', 'epic', 'FR-1'),
  art('S-1', 'story', 'E-1', { status: 'done' }),
  art('S-2', 'story', 'E-1', {
    status: 'in-progress',
    description: 'Teams see changes without refreshing.',
    dependencies: ['S-1', 'S-9'],
    links: ['FR-1'],
    tests: { passed: 2, failed: 1, total: 4, failing: [{ id: 'TC-7', title: 'Drag reorders' }] },
    code: { files: 4, commits: 3 },
    ux: ['UJ-2'],
    validation: { errors: 0, warnings: 1, messages: ['AC-3 has no test case'] },
    nextUp: { rank: 1, step: 'fix', role: 'developer' },
    metadata: {
      acceptanceCriteria: [{ id: 'AC-1', status: 'verified' }, { id: 'AC-2', status: 'verified' }, { id: 'AC-3', status: 'draft' }],
      tasks: [{ id: 'T-1', status: 'done' }, { id: 'T-2', status: 'in-progress' }],
    } as Artifact['metadata'],
  }),
  art('S-3', 'story', 'E-2', { dependencies: ['S-2'], status: 'blocked' }),
];

describe('buildThread', () => {
  const t = buildThread(project(), 'S-2')!;

  it('places the card under its whole path', () => {
    expect(t.card).toMatchObject({ id: 'S-2', kind: 'active' });
    expect(t.path.map(r => r.id)).toEqual(['vision', 'prd', 'FR-1', 'E-1']);
    expect(t.why).toBe('Teams see changes without refreshing.');
  });

  it('collects proof: acceptance, tasks, tests, code, UX', () => {
    expect(t.acceptance).toEqual({ met: 2, total: 3 });
    expect(t.tasks).toEqual({ done: 1, total: 2 });
    expect(t.tests?.failing).toEqual([{ id: 'TC-7', title: 'Drag reorders' }]);
    expect(t.code).toEqual({ files: 4, commits: 3 });
    expect(t.ux).toEqual(['UJ-2']);
  });

  it('shows what it depends on (known cards only), what it blocks and what it traces to', () => {
    expect(t.dependsOn.map(r => [r.id, r.kind])).toEqual([['S-1', 'done']]);
    expect(t.blocks.map(r => [r.id, r.kind])).toEqual([['S-3', 'blocked']]);
    expect(t.tracesTo.map(r => r.id)).toEqual(['FR-1']);
    expect(buildThread(project(), 'FR-1')!.tracedBy.map(r => r.id)).toEqual(['S-2']);
  });

  it('lists criteria (marking untested ones), tasks and the Definition of Done', () => {
    const items = project().map(a => (a.id === 'S-2'
      ? { ...a, untestedAcs: ['AC-3'], dod: [{ id: 'D-1', item: 'Reviewed', required: true, confirmed: true }] }
      : a));
    const s2 = buildThread(items, 'S-2')!;
    expect(s2.criteria.map(c => [c.id, c.verified, c.untested])).toEqual([['AC-1', true, false], ['AC-2', true, false], ['AC-3', false, true]]);
    expect(s2.taskList.map(task => [task.id, task.done])).toEqual([['T-1', true], ['T-2', false]]);
    expect(s2.dod).toEqual([{ id: 'D-1', item: 'Reviewed', required: true, confirmed: true }]);
    expect(buildThread(items, 'E-1')!.criteria).toEqual([]);
  });

  it('keeps the whole description only when it had to be cut', () => {
    expect(t.whyFull).toBeUndefined();
    const long = 'x '.repeat(200).trim();
    const cut = buildThread([art('E-9', 'epic', undefined, { description: long })], 'E-9')!;
    expect(cut.why.endsWith('…')).toBe(true);
    expect(cut.whyFull).toBe(long);
  });

  it('carries gaps and the next step', () => {
    expect(t.gaps.messages).toEqual(['AC-3 has no test case']);
    expect(t.nextUp).toEqual({ rank: 1, step: 'fix', role: 'developer' });
  });

  it('gives a parent its children and progress', () => {
    const e = buildThread(project(), 'E-1')!;
    expect(e.children.map(r => r.id)).toEqual(['S-1', 'S-2']);
    expect(e.progress).toEqual({ done: 1, total: 2, unit: 'stories' });
    expect(e.acceptance).toBeUndefined();
  });

  it('returns null for an unknown card and survives a parent cycle', () => {
    expect(buildThread(project(), 'nope')).toBeNull();
    const loop = [art('A', 'epic', 'B'), art('B', 'story', 'A')];
    expect(buildThread(loop, 'A')!.path.map(r => r.id)).toEqual(['B']);
  });
});

describe('buildHome', () => {
  const h = buildHome(project());

  it('introduces the project from the vision', () => {
    expect(h.title).toBe('TaskFlow');
    expect(h.why).toBe('Help teams stay in flow.');
  });

  it('lists epics with progress', () => {
    expect(h.epics.map(e => [e.ref.id, e.progress?.done, e.progress?.total])).toEqual([['E-1', 1, 2], ['E-2', 0, 1]]);
  });

  it('ranks gaps (failing tests above warnings) and the next steps', () => {
    expect(h.gaps.map(g => g.ref.id)).toEqual(['S-2']);
    expect(h.gaps[0]).toMatchObject({ failingTests: 1, warnings: 1, first: 'AC-3 has no test case' });
    expect(h.nextUp.map(n => n.ref.id)).toEqual(['S-2']);
  });

  it('counts cards, done and blocked', () => {
    expect(h.counts).toEqual({ cards: 8, done: 1, blocked: 1 });
  });

  it('has a sensible title with no vision or PRD', () => {
    expect(buildHome([art('S-1', 'story')]).title).toBe('Your project');
  });
});

describe('statusKind', () => {
  it('groups statuses', () => {
    expect(['done', 'verified', 'in-progress', 'blocked', 'draft', undefined].map(statusKind))
      .toEqual(['done', 'done', 'active', 'blocked', 'open', 'open']);
  });
});

describe('project page filters', () => {
  it('narrows to one epic and its cards, keeping the project title', () => {
    expect(subtree(project(), 'E-1').map(a => a.id)).toEqual(['E-1', 'S-1', 'S-2']);
    const h = buildFilteredHome(project(), { epic: 'E-2' });
    expect(h.title).toBe('TaskFlow');
    expect(h.epics.map(e => e.ref.id)).toEqual(['E-2']);
    expect(h.nextUp).toEqual([]);
    expect(h.counts).toEqual({ cards: 2, done: 0, blocked: 1 });
  });

  it('narrows next steps to one role', () => {
    expect(nextUpRoles(project())).toEqual(['developer']);
    expect(buildFilteredHome(project(), { role: 'tester' }).nextUp).toEqual([]);
    expect(buildFilteredHome(project(), { role: 'developer' }).nextUp.map(n => n.ref.id)).toEqual(['S-2']);
  });

  it('lists the test cases the extension found for any card', () => {
    const items = project().map(a => (a.id === 'FR-1'
      ? { ...a, tests: { passed: 1, failed: 0, total: 1, cases: [{ id: 'TC-9', title: 'Boards', status: 'passed', runs: ['passed' as const], covers: ['FR-1'] }] } }
      : a));
    expect(buildThread(items, 'FR-1')!.testCases).toEqual([
      { id: 'TC-9', title: 'Boards', status: 'passed', runs: ['passed'], covers: ['FR-1'], flaky: false, stale: false, quarantined: false },
    ]);
  });
});
