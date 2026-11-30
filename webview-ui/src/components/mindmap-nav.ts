/**
 * Pure helpers for mind-map interaction: branch sets for hover highlighting,
 * keyboard moves along the tree, and the default fold for large projects.
 * Kept free of React so they can be unit-tested directly.
 */

import type { Artifact } from '../types';
import type { MindmapLayout, MindmapNodeInfo } from './mindmap-layout';

type InfoMap = ReadonlyMap<string, MindmapNodeInfo>;

/** Above this many artifacts, the mind map opens with epics folded. */
export const AUTO_FOLD_THRESHOLD = 60;
/** Types folded by default on large projects (their stories/tasks hide). */
const AUTO_FOLD_TYPES = new Set<Artifact['type']>(['epic']);

/** Ancestor ids of `id`, nearest first. Guards against malformed cycles. */
export function ancestorsOf(id: string, info: InfoMap): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let cur = info.get(id)?.parentId;
  while (cur && !seen.has(cur)) {
    out.push(cur);
    seen.add(cur);
    cur = info.get(cur)?.parentId;
  }
  return out;
}

/** The node, its ancestors and its visible descendants — one branch. */
export function branchOf(id: string, info: InfoMap): Set<string> {
  const branch = new Set<string>([id, ...ancestorsOf(id, info)]);
  const stack = [id];
  while (stack.length > 0) {
    const node = info.get(stack.pop()!);
    if (!node || node.collapsed) continue;
    for (const child of node.childIds) {
      if (branch.has(child)) continue;
      branch.add(child);
      stack.push(child);
    }
  }
  return branch;
}

/** Folded ancestors that hide `id`; unfold these to reveal it. */
export function foldedAncestors(id: string, info: InfoMap): string[] {
  return ancestorsOf(id, info).filter(a => info.get(a)?.collapsed);
}

const PROBLEM_STATUSES = new Set<string>(['blocked', 'failed', 'rejected']);

/** A card needs attention: blocked/failed, validation found gaps, or its tests fail. */
export function isProblem(a: Artifact): boolean {
  return PROBLEM_STATUSES.has(a.status)
    || (!!a.validation && (a.validation.errors > 0 || a.validation.warnings > 0))
    || (a.tests?.failed ?? 0) > 0;
}

/** Problem cards plus every ancestor, so each problem keeps its path to the root. */
export function problemBranches(artifacts: readonly Artifact[]): Artifact[] {
  const byId = new Map(artifacts.map(a => [a.id, a]));
  const keep = new Set<string>();
  for (const a of artifacts) {
    if (!isProblem(a)) continue;
    let cur: Artifact | undefined = a;
    while (cur && !keep.has(cur.id)) {
      keep.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return artifacts.filter(a => keep.has(a.id));
}

/** Every node with children (fold all). */
export function allFoldable(info: InfoMap): Set<string> {
  return new Set([...info.entries()].filter(([, n]) => n.childIds.length > 0).map(([id]) => id));
}

/**
 * Folds that show the tree down to `level` (hierarchy level, e.g. 4 = epics):
 * nodes at that level with children are folded; everything above is open.
 */
export function foldsAtLevel(artifacts: readonly Artifact[], info: InfoMap, level: number, levelOf: (type: string) => number | undefined): Set<string> {
  return new Set(artifacts
    .filter(a => levelOf(a.type) === level && (info.get(a.id)?.childIds.length ?? 0) > 0)
    .map(a => a.id));
}

/** Ids to fold when a large project first opens in the mind map. */
export function defaultFolds(artifacts: readonly Artifact[]): Set<string> {
  if (artifacts.length <= AUTO_FOLD_THRESHOLD) return new Set();
  const hasChild = new Set(artifacts.map(a => a.parentId).filter((p): p is string => !!p));
  return new Set(artifacts.filter(a => AUTO_FOLD_TYPES.has(a.type) && hasChild.has(a.id)).map(a => a.id));
}

export type TreeKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export interface TreeMove {
  /** Card to select next. */
  select?: string;
  /** Node whose fold state should flip instead of moving. */
  toggle?: string;
}

/**
 * Where an arrow key goes from the selected card:
 * Left → parent; Right → unfold, then first child; Up/Down → the
 * neighbouring visible card in the same column.
 */
export function treeMove(id: string, key: TreeKey, layout: Pick<MindmapLayout, 'nodes' | 'info'>): TreeMove {
  const node = layout.info.get(id);
  if (!node) return {};
  switch (key) {
    case 'ArrowLeft':
      return node.parentId ? { select: node.parentId } : {};
    case 'ArrowRight':
      if (node.childIds.length === 0) return {};
      return node.collapsed ? { toggle: id } : { select: node.childIds[0] };
    case 'ArrowUp':
    case 'ArrowDown': {
      const self = layout.nodes.find(n => n.id === id);
      if (!self) return {};
      const column = layout.nodes
        .filter(n => n.position.x === self.position.x)
        .sort((a, b) => a.position.y - b.position.y);
      const i = column.findIndex(n => n.id === id);
      const next = column[key === 'ArrowUp' ? i - 1 : i + 1];
      return next ? { select: next.id } : {};
    }
  }
}

/** One card move: a story to another epic, or an epic under another requirement. */
export interface CardMove {
  kind: 'story' | 'epic';
  id: string;
  /** Where it goes (epic id for a story, requirement id for an epic). */
  to: string;
  /** Where it was — used to undo. */
  from: string;
}

const MOVE_TARGET: Record<CardMove['kind'], Artifact['type']> = { story: 'epic', epic: 'requirement' };

/**
 * Moves for dropping `draggedId` on `targetId`: the dragged card, plus every
 * picked card of the same type, minus cards already there. Empty when the
 * drop makes no sense (wrong target type, unknown ids).
 */
export function planMoves(artifacts: readonly Artifact[], picked: ReadonlySet<string>, targetId: string, draggedId: string): CardMove[] {
  const byId = new Map(artifacts.map(a => [a.id, a]));
  const dragged = byId.get(draggedId);
  const target = byId.get(targetId);
  if (!dragged || !target || (dragged.type !== 'story' && dragged.type !== 'epic')) return [];
  const kind = dragged.type;
  if (target.type !== MOVE_TARGET[kind]) return [];
  const ids = picked.has(draggedId) ? [...picked].filter(id => byId.get(id)?.type === kind) : [draggedId];
  return ids
    .map(id => byId.get(id)!)
    .filter(a => a.parentId !== targetId)
    .map(a => ({ kind, id: a.id, to: targetId, from: a.parentId ?? '' }));
}

/** The moves that put things back (cards whose old place is known). */
export function undoMoves(moves: readonly CardMove[]): CardMove[] {
  return moves.filter(m => m.from).map(m => ({ ...m, to: m.from, from: m.to }));
}
