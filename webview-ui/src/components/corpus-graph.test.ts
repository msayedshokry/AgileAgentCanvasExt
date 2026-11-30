/**
 * Tests for corpus-graph.ts — the 3D corpus data model (no three.js).
 */
import { describe, it, expect } from 'vitest';
import {
  EMPTY_LEGEND_FILTER, LABEL_ALL_LIMIT, buildCorpusGraph, intersectMatches, legendMatches, linkColor, nodeLook,
  bandSpacing, levelX, nodeTooltip, searchMatches, shouldLabel, statusKind, typeToPhase,
} from './corpus-graph';
import type { Artifact } from '../types';

function art(id: string, type: Artifact['type'], extra: Partial<Artifact> = {}): Artifact {
  return {
    id, type, title: `Title ${id}`, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, dependencies: [], metadata: {},
    ...extra,
  };
}

describe('buildCorpusGraph', () => {
  it('makes one node per artifact with phase, status and gap info', () => {
    const { nodes } = buildCorpusGraph([
      art('FR-1', 'requirement', { status: 'approved' }),
      art('S-1', 'story', { status: 'blocked', validation: { errors: 1, warnings: 2, messages: ['No ACs'] } }),
      art('S-2', 'story', { validation: { errors: 0, warnings: 1, messages: ['No tests'] } }),
    ]);
    expect(nodes.map(n => [n.id, n.phase, n.statusKind, n.gap])).toEqual([
      ['FR-1', 1, 'done', null],
      ['S-1', 3, 'blocked', 'error'],
      ['S-2', 3, 'open', 'warning'],
    ]);
    expect(nodes[1].gapMessages).toEqual(['No ACs']);
  });

  it('types links and drops a dependency that repeats a parent link', () => {
    const { links } = buildCorpusGraph([
      art('E-1', 'epic'),
      art('S-1', 'story', { parentId: 'E-1', dependencies: ['E-1', 'S-2'] }),
      art('S-2', 'story', { parentId: 'E-1' }),
    ]);
    expect(links).toEqual([
      { source: 'E-1', target: 'S-1', kind: 'hierarchy' },
      { source: 'E-1', target: 'S-2', kind: 'hierarchy' },
      { source: 'S-2', target: 'S-1', kind: 'dependency' },
    ]);
  });

  it('ignores links to artifacts that are not shown and self links', () => {
    const { links } = buildCorpusGraph([art('S-1', 'story', { parentId: 'gone', dependencies: ['S-1', 'missing'] })]);
    expect(links).toEqual([]);
  });

  it('makes structural artifacts bigger', () => {
    const { nodes } = buildCorpusGraph([art('E', 'epic'), art('S', 'story')]);
    expect(nodes[0].val).toBeGreaterThan(nodes[1].val);
  });
});

describe('statusKind / typeToPhase / levelX', () => {
  it('groups statuses into done, active, blocked and open', () => {
    expect(['done', 'complete', 'approved'].map(statusKind)).toEqual(['done', 'done', 'done']);
    expect(['in-progress', 'implementing', 'review'].map(statusKind)).toEqual(['active', 'active', 'active']);
    expect(['blocked', 'failed'].map(statusKind)).toEqual(['blocked', 'blocked']);
    expect(['draft', 'backlog', undefined].map(statusKind)).toEqual(['open', 'open', 'open']);
  });

  it('maps types to phases, defaulting to implementation', () => {
    expect(['vision', 'prd', 'architecture', 'epic', 'research'].map(t => typeToPhase(t as Artifact['type'])))
      .toEqual([0, 1, 2, 3, 3]);
  });

  it('spreads hierarchy levels left to right around the origin', () => {
    expect(levelX(0)).toBeLessThan(levelX(4));
    expect(levelX(4)).toBeLessThan(levelX(6));
    expect(levelX(0)).toBe(-levelX(6));
  });

  it('widens the bands on big graphs', () => {
    expect(bandSpacing(20)).toBe(90);
    expect(bandSpacing(600)).toBeGreaterThan(250);
    expect(levelX(6, 600)).toBeGreaterThan(levelX(6, 20));
  });

  it('bands epics, stories and tasks separately; documents by phase', () => {
    const { nodes } = buildCorpusGraph([art('E', 'epic'), art('S', 'story'), art('T', 'task'), art('R', 'research')]);
    expect(nodes.map(n => n.level)).toEqual([4, 5, 6, 5]);
  });
});

describe('search, look and link colour', () => {
  const list = [art('E-1', 'epic', { title: 'Login flow' }), art('S-9', 'story', { title: 'Reset password' })];

  it('matches title or id, case-insensitively; blank query means no search', () => {
    expect(searchMatches(list, '  ')).toBeNull();
    expect([...searchMatches(list, 'LOGIN')!]).toEqual(['E-1']);
    expect([...searchMatches(list, 's-9')!]).toEqual(['S-9']);
  });

  it('gives selection priority over search, and dims non-matches', () => {
    const node = { id: 'E-1', color: '#4caf50' };
    expect(nodeLook(node, null, null)).toEqual({ color: '#4caf50', scale: 1, opacity: 1 });
    expect(nodeLook(node, 'E-1', new Set(['S-9']))).toMatchObject({ color: '#ffffff', scale: 1.5 });
    expect(nodeLook(node, null, new Set(['S-9']))).toMatchObject({ opacity: 0.15 });
    expect(nodeLook(node, null, new Set(['E-1']))).toMatchObject({ color: '#4caf50', scale: 1.6 });
  });

  it('colours links by kind and fades them during a search', () => {
    expect(linkColor('hierarchy', false, false, false)).toBe('rgba(190,190,190,0.55)');
    expect(linkColor('dependency', false, false, false)).toBe('rgba(255,179,0,0.8)');
    expect(linkColor('dependency', true, true, true)).toBe('rgba(255,179,0,0.8)');
    expect(linkColor('dependency', true, false, true)).toBe('rgba(255,179,0,0.3)');
    expect(linkColor('hierarchy', false, false, true)).toBe('rgba(90,90,90,0.12)');
  });
});

describe('tooltip and labels', () => {
  it('lists title, type, status and validation findings', () => {
    const [node] = buildCorpusGraph([
      art('S-1', 'story', { status: 'in-progress', validation: { errors: 1, warnings: 0, messages: ['Missing ACs'] } }),
    ]).nodes;
    expect(nodeTooltip(node)).toBe('Title S-1\nstory · In progress (in-progress)\n• Missing ACs');
  });

  it('labels everything on small graphs, only structural types on large ones', () => {
    expect(shouldLabel({ type: 'task' }, 10)).toBe(true);
    expect(shouldLabel({ type: 'task' }, LABEL_ALL_LIMIT + 1)).toBe(false);
    expect(shouldLabel({ type: 'epic' }, LABEL_ALL_LIMIT + 1)).toBe(true);
  });
});

describe('legend filter', () => {
  const { nodes } = buildCorpusGraph([
    art('E-1', 'epic', { status: 'blocked' }),
    art('S-1', 'story', { status: 'done', validation: { errors: 0, warnings: 1, messages: [] } }),
    art('FR-1', 'requirement', { status: 'blocked' }),
  ]);
  const f = (over: Partial<typeof EMPTY_LEGEND_FILTER>) => ({ ...EMPTY_LEGEND_FILTER, ...over });

  it('is inactive with nothing picked', () => {
    expect(legendMatches(nodes, EMPTY_LEGEND_FILTER)).toBeNull();
  });

  it('ORs within a group and ANDs across groups', () => {
    expect([...legendMatches(nodes, f({ statuses: new Set(['blocked', 'done']) }))!].sort()).toEqual(['E-1', 'FR-1', 'S-1']);
    expect([...legendMatches(nodes, f({ statuses: new Set(['blocked']), phases: new Set([3]) }))!]).toEqual(['E-1']);
    expect([...legendMatches(nodes, f({ gaps: new Set(['warning']) }))!]).toEqual(['S-1']);
  });

  it('intersects with search, treating null as no constraint', () => {
    expect(intersectMatches(null, null)).toBeNull();
    expect([...intersectMatches(new Set(['a', 'b']), null)!]).toEqual(['a', 'b']);
    expect([...intersectMatches(new Set(['a', 'b']), new Set(['b', 'c']))!]).toEqual(['b']);
  });
});

describe('light theme palette', () => {
  it('uses deeper phase and ring colours, and a dark selection colour', () => {
    const [node] = buildCorpusGraph([art('E', 'epic', { status: 'done' })], { light: true }).nodes;
    expect(node.color).toBe('#15803D');
    expect(node.ringColor).toBe('#15803D');
    expect(nodeLook(node, 'E', null, true).color).toBe('#111111');
    expect(nodeLook(node, null, new Set(['x']), true).color).toBe('#d6d6d6');
    expect(linkColor('dependency', false, false, false, true)).toBe('rgba(180,83,9,0.8)');
  });
});

describe('project signals', () => {
  const list = [
    art('FR-1', 'requirement', { ux: ['UJ-1'] }),
    art('S-1', 'story', {
      parentId: 'E-1', links: ['FR-1'], tests: { passed: 1, failed: 1, total: 3 }, code: { files: 2 },
      nextUp: { rank: 2, step: 'test', role: 'tester' },
    }),
    art('E-1', 'epic'),
  ];
  const { nodes, links } = buildCorpusGraph(list);
  const s1 = nodes.find(n => n.id === 'S-1')!;

  it('draws relation links as their own kind, after hierarchy', () => {
    expect(links).toContainEqual({ source: 'S-1', target: 'FR-1', kind: 'trace' });
    expect(links).toContainEqual({ source: 'E-1', target: 'S-1', kind: 'hierarchy' });
    expect(linkColor('trace', false, false, false)).toMatch(/^rgba\(79,195,247,/);
  });

  it('carries tests, code, UX and Next Up into the tooltip', () => {
    expect(nodeTooltip(s1)).toBe([
      'Title S-1', 'story · Not started (draft)', 'Next up #2: test (tester)',
      'Tests: 1 passed, 1 failed of 3', 'Code: 2 files',
    ].join('\n'));
    expect(nodeTooltip(nodes.find(n => n.id === 'FR-1')!)).toContain('UX: UJ-1');
  });

  it('filters by Next up and failing tests from the legend', () => {
    const f = { ...EMPTY_LEGEND_FILTER, extras: new Set(['next-up'] as const) };
    expect([...legendMatches(nodes, f)!]).toEqual(['S-1']);
    const g = { ...EMPTY_LEGEND_FILTER, extras: new Set(['failing-tests'] as const) };
    expect([...legendMatches(nodes, g)!]).toEqual(['S-1']);
  });
});
