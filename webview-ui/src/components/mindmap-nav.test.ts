/**
 * Tests for mindmap-nav.ts — pure tree navigation helpers.
 */
import { describe, it, expect } from 'vitest';
import { computeMindmap, hierarchyLevel } from './mindmap-layout';
import {
  AUTO_FOLD_THRESHOLD, allFoldable, ancestorsOf, branchOf, defaultFolds, foldedAncestors, foldsAtLevel, isProblem,
  planMoves, problemBranches, treeMove, undoMoves,
} from './mindmap-nav';
import type { Artifact } from '../types';

function art(id: string, type: Artifact['type'], parentId?: string): Artifact {
  return {
    id, type, title: id, parentId, description: '', status: 'draft',
    position: { x: 0, y: 0 }, size: { width: 0, height: 0 }, dependencies: [], metadata: {},
  };
}

const tree = (): Artifact[] => [
  art('prd', 'prd'),
  art('FR-1', 'requirement', 'prd'),
  art('FR-2', 'requirement', 'prd'),
  art('E-1', 'epic', 'FR-1'),
  art('E-2', 'epic', 'FR-2'),
  art('S-1', 'story', 'E-1'),
  art('S-2', 'story', 'E-1'),
  art('S-3', 'story', 'E-2'),
];

describe('ancestorsOf / branchOf', () => {
  it('lists ancestors nearest first', () => {
    const { info } = computeMindmap(tree());
    expect(ancestorsOf('S-1', info)).toEqual(['E-1', 'FR-1', 'prd']);
    expect(ancestorsOf('prd', info)).toEqual([]);
  });

  it('builds a branch from ancestors and descendants only', () => {
    const { info } = computeMindmap(tree());
    expect([...branchOf('E-1', info)].sort()).toEqual(['E-1', 'FR-1', 'S-1', 'S-2', 'prd']);
  });

  it('stops the branch at folded nodes', () => {
    const { info } = computeMindmap(tree(), { collapsed: new Set(['E-1']) });
    expect(branchOf('FR-1', info).has('S-1')).toBe(false);
  });

  it('finds the folded ancestors that hide a node', () => {
    const { info } = computeMindmap(tree(), { collapsed: new Set(['E-1', 'FR-1']) });
    expect(foldedAncestors('S-1', info).sort()).toEqual(['E-1', 'FR-1']);
  });
});

describe('defaultFolds', () => {
  it('folds nothing on small projects', () => {
    expect(defaultFolds(tree()).size).toBe(0);
  });

  it('folds epics with children on large projects', () => {
    const big = [...tree()];
    for (let i = 0; big.length <= AUTO_FOLD_THRESHOLD; i++) big.push(art(`T-${i}`, 'task', 'S-3'));
    expect([...defaultFolds(big)].sort()).toEqual(['E-1', 'E-2']);
  });
});

describe('treeMove', () => {
  const layout = computeMindmap(tree());

  it('goes to the parent on Left and the first child on Right', () => {
    expect(treeMove('E-1', 'ArrowLeft', layout)).toEqual({ select: 'FR-1' });
    expect(treeMove('E-1', 'ArrowRight', layout)).toEqual({ select: 'S-1' });
  });

  it('unfolds instead of moving right from a folded node', () => {
    const folded = computeMindmap(tree(), { collapsed: new Set(['E-1']) });
    expect(treeMove('E-1', 'ArrowRight', folded)).toEqual({ toggle: 'E-1' });
  });

  it('moves between neighbours in the same column, across parents', () => {
    expect(treeMove('S-2', 'ArrowDown', layout)).toEqual({ select: 'S-3' });
    expect(treeMove('S-3', 'ArrowUp', layout)).toEqual({ select: 'S-2' });
  });

  it('does nothing at the edges', () => {
    expect(treeMove('prd', 'ArrowLeft', layout)).toEqual({});
    expect(treeMove('S-1', 'ArrowRight', layout)).toEqual({});
    expect(treeMove('S-1', 'ArrowUp', layout)).toEqual({});
    expect(treeMove('missing', 'ArrowUp', layout)).toEqual({});
  });
});

describe('problem filter', () => {
  it('treats blocked/failed cards and validation gaps as problems', () => {
    expect(isProblem({ ...art('a', 'story'), status: 'blocked' })).toBe(true);
    expect(isProblem({ ...art('a', 'story'), status: 'failed' })).toBe(true);
    expect(isProblem({ ...art('a', 'story'), validation: { errors: 0, warnings: 1, messages: [] } })).toBe(true);
    expect(isProblem(art('a', 'story'))).toBe(false);
  });

  it('keeps each problem with its path to the root and drops healthy branches', () => {
    const input = tree().map(a => (a.id === 'S-2' ? { ...a, status: 'blocked' as const } : a));
    expect(problemBranches(input).map(a => a.id)).toEqual(['prd', 'FR-1', 'E-1', 'S-2']);
  });

  it('returns nothing when there are no problems', () => {
    expect(problemBranches(tree())).toEqual([]);
  });
});

describe('bulk folds', () => {
  const { info } = computeMindmap(tree());

  it('folds every node with children', () => {
    expect([...allFoldable(info)].sort()).toEqual(['E-1', 'E-2', 'FR-1', 'FR-2', 'prd']);
  });

  it('shows the tree down to a level by folding that level', () => {
    expect([...foldsAtLevel(tree(), info, 4, hierarchyLevel)].sort()).toEqual(['E-1', 'E-2']);
    expect([...foldsAtLevel(tree(), info, 3, hierarchyLevel)].sort()).toEqual(['FR-1', 'FR-2']);
  });
});

describe('problem filter — failing tests', () => {
  it('counts a card with failing tests as a problem', () => {
    expect(isProblem({ ...art('a', 'story'), tests: { passed: 2, failed: 1, total: 3 } })).toBe(true);
    expect(isProblem({ ...art('a', 'story'), tests: { passed: 3, failed: 0, total: 3 } })).toBe(false);
  });
});

describe('planMoves / undoMoves', () => {
  const items = [...tree(), art('S-4', 'story', 'E-2')];

  it('moves a story to an epic and an epic to a requirement', () => {
    expect(planMoves(items, new Set(), 'E-2', 'S-1')).toEqual([{ kind: 'story', id: 'S-1', to: 'E-2', from: 'E-1' }]);
    expect(planMoves(items, new Set(), 'FR-2', 'E-1')).toEqual([{ kind: 'epic', id: 'E-1', to: 'FR-2', from: 'FR-1' }]);
  });

  it('takes the other picked cards of the same type along, skipping ones already there', () => {
    const picked = new Set(['S-1', 'S-2', 'S-3', 'E-1']);
    expect(planMoves(items, picked, 'E-2', 'S-1').map(m => m.id)).toEqual(['S-1', 'S-2']); // S-3 is already in E-2
  });

  it('ignores drops on the wrong kind of card', () => {
    expect(planMoves(items, new Set(), 'S-2', 'S-1')).toEqual([]);
    expect(planMoves(items, new Set(), 'E-2', 'E-1')).toEqual([]);
    expect(planMoves(items, new Set(), 'E-2', 'prd')).toEqual([]);
    expect(planMoves(items, new Set(), 'E-2', 'missing')).toEqual([]);
  });

  it('reverses moves whose old place is known', () => {
    const moves = planMoves(items, new Set(), 'E-2', 'S-1');
    expect(undoMoves(moves)).toEqual([{ kind: 'story', id: 'S-1', to: 'E-1', from: 'E-2' }]);
    expect(undoMoves([{ kind: 'story', id: 'X', to: 'E-2', from: '' }])).toEqual([]);
  });
});
