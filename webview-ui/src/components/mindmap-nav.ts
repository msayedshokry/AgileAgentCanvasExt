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
