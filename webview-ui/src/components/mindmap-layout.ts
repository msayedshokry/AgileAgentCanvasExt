/**
 * Mind-map layout engine — a tidy left-to-right hierarchy.
 *
 * The tree comes from `parentId` links (brief → vision → PRD → requirements →
 * epics → stories → tasks). Each artifact type sits in a fixed hierarchy
 * level, and each level that has content gets one column, so a column always
 * means the same kind of thing ("Epics", "Stories") and can carry a header.
 *
 * Vertical placement is a classic tidy tree: leaves stack top to bottom in
 * source order, and every parent is centred on the span of its children.
 * Subtrees never interleave, so a parent's descendants always form one
 * contiguous band to its right — the band *is* the grouping, no boxes needed.
 *
 * Folded nodes are laid out as leaves; their descendants are left out of
 * `nodes` but still described in `info` (counts, progress, links) so the
 * canvas can show "+N" badges and unfold on demand. Parentless artifacts of
 * types outside the hierarchy (research notes, retros, …) go into a separate
 * "Other artifacts" grid below the tree instead of crowding column 0.
 */

import type { Artifact } from '../types';

// ── Layout constants ────────────────────────────────────────────────────────
// Single source of truth, shared with mindmap-layout.test.ts via LAYOUT_CONSTANTS.
const NODE_W = 184;        // card width
const NODE_H = 72;         // card height (compact card render height)
const LEVEL_GAP = 88;      // horizontal gap between level columns (room for elbow connectors)
const LEAF_GAP = 10;       // vertical gap between two leaf siblings
const BRANCH_GAP = 28;     // vertical gap when either neighbouring sibling has children
const ROOT_GAP = 64;       // vertical gap between separate root trees
const ROOT_X = 40;         // left margin
const ROOT_Y = 132;        // top margin: headers clear the floating toolbar at zoom 1
const HEADER_OFFSET = 52;  // column header sits this far above ROOT_Y
const MIN_LOOSE_PER_ROW = 3; // "Other artifacts" grid is at least this many cards wide

type Phase = 'discovery' | 'planning' | 'solutioning' | 'implementation' | 'details';

interface LevelInfo { level: number; label: string; phase: Phase }

/**
 * Hierarchy level per artifact type. Types sharing a level are siblings in
 * the BMAD model (e.g. requirements and architecture both hang off the PRD).
 */
const TYPE_LEVELS: Record<string, LevelInfo> = {
  'product-brief':         { level: 0, label: 'Briefs',        phase: 'discovery' },
  'vision':                { level: 1, label: 'Vision',        phase: 'discovery' },
  'prd':                   { level: 2, label: 'PRD',           phase: 'planning' },
  'requirement':           { level: 3, label: 'Requirements',  phase: 'planning' },
  'nfr':                   { level: 3, label: 'NFRs',          phase: 'planning' },
  'additional-req':        { level: 3, label: 'Additional',    phase: 'planning' },
  'risk':                  { level: 3, label: 'Risks',         phase: 'planning' },
  'architecture':          { level: 3, label: 'Architecture',  phase: 'solutioning' },
  'architecture-decision': { level: 4, label: 'Decisions',     phase: 'solutioning' },
  'system-component':      { level: 4, label: 'Components',    phase: 'solutioning' },
  'epic':                  { level: 4, label: 'Epics',         phase: 'implementation' },
  'story':                 { level: 5, label: 'Stories',       phase: 'implementation' },
  'use-case':              { level: 5, label: 'Use cases',     phase: 'implementation' },
  'test-strategy':         { level: 5, label: 'Test strategy', phase: 'details' },
  'test-design':           { level: 5, label: 'Test design',   phase: 'details' },
  'test-coverage':         { level: 5, label: 'Coverage',      phase: 'details' },
  'task':                  { level: 6, label: 'Tasks',         phase: 'details' },
  'test-case':             { level: 6, label: 'Test cases',    phase: 'details' },
};

/** Statuses that count as finished work in progress roll-ups. */
const DONE_STATUSES = new Set<string>(['done', 'complete', 'completed']);
/** Work-item types rolled up into parent progress, most meaningful first. */
const PROGRESS_UNITS = [
  { type: 'story', unit: 'stories' },
  { type: 'task', unit: 'tasks' },
] as const;

/** Column header label for a type, also used for types outside TYPE_LEVELS. */
function typeLabel(type: string): string {
  const known = TYPE_LEVELS[type]?.label;
  if (known) return known;
  const words = type.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Hierarchy level of a type (0 = briefs … 6 = tasks), or undefined outside it. */
export function hierarchyLevel(type: string): number | undefined {
  return TYPE_LEVELS[type]?.level;
}

/** True for types that have a place in the hierarchy columns. */
export function isHierarchyType(type: string): boolean {
  return type in TYPE_LEVELS;
}

/** Order of types within one parent's children: hierarchy level, then table order. */
const TYPE_ORDER = new Map(Object.keys(TYPE_LEVELS).map((t, i) => [t, i]));

export interface MindmapColumn {
  /** Column index (0 = leftmost). */
  index: number;
  x: number;
  y: number;
  width: number;
  /** Type labels present in this column, most frequent first. */
  label: string;
  count: number;
  phase: Phase;
}

/** A labelled block outside the hierarchy columns (e.g. "Other artifacts"). */
export interface MindmapGroup {
  label: string;
  count: number;
  x: number;
  y: number;
  width: number;
}

export interface MindmapProgress {
  done: number;
  total: number;
  /** What was counted, e.g. "stories". */
  unit: string;
}

/** Structural facts about one artifact, including folded-away ones. */
export interface MindmapNodeInfo {
  /** Effective tree parent (after cycle breaking); undefined for roots. */
  parentId?: string;
  /** Children in display order. */
  childIds: string[];
  /** All descendants, folded or not. */
  descendantCount: number;
  /** True when this node is folded and has children. */
  collapsed: boolean;
  /** False when a folded ancestor hides this node. */
  visible: boolean;
  /** Finished/total work items underneath, when there are any. */
  progress?: MindmapProgress;
  /** 1-based tree depth and position among siblings (for ARIA tree semantics). */
  depth: number;
  posInSet: number;
  setSize: number;
}

export interface MindmapLayout {
  /** Visible, positioned artifacts. */
  nodes: Artifact[];
  columns: MindmapColumn[];
  groups: MindmapGroup[];
  /** Every input artifact by id. */
  info: Map<string, MindmapNodeInfo>;
}

export interface MindmapOptions {
  /** Ids of nodes whose children are folded away. */
  collapsed?: ReadonlySet<string>;
}

interface TreeNode {
  artifact: Artifact;
  order: number;      // index in the input — preserves the author's ordering
  level: number;      // hierarchy level (pre-compression)
  children: TreeNode[];
  parent?: TreeNode;
  collapsed: boolean;
  y: number;
}

function compareSiblings(a: TreeNode, b: TreeNode): number {
  if (a.level !== b.level) return a.level - b.level;
  const ta = TYPE_ORDER.get(a.artifact.type) ?? Number.MAX_SAFE_INTEGER;
  const tb = TYPE_ORDER.get(b.artifact.type) ?? Number.MAX_SAFE_INTEGER;
  if (ta !== tb) return ta - tb;
  return a.order - b.order;
}

/** Build the forest from parentId links. Cycles are broken, nothing is dropped. */
function buildForest(artifacts: Artifact[], collapsed: ReadonlySet<string>): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  artifacts.forEach((artifact, order) => {
    byId.set(artifact.id, {
      artifact, order, level: 0, children: [], y: 0,
      collapsed: collapsed.has(artifact.id),
    });
  });

  const roots: TreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.artifact.parentId ? byId.get(node.artifact.parentId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }

  // Assign levels top-down; a child always sits at least one level right of
  // its parent, even if its type would put it further left.
  const visited = new Set<TreeNode>();
  const assign = (node: TreeNode, parent: TreeNode | undefined) => {
    visited.add(node);
    node.parent = parent;
    const natural = TYPE_LEVELS[node.artifact.type]?.level;
    node.level = parent
      ? Math.max(natural ?? parent.level + 1, parent.level + 1)
      : (natural ?? 0);
    node.children = node.children.filter(c => !visited.has(c));
    node.children.sort(compareSiblings);
    for (const child of node.children) assign(child, node);
  };
  for (const root of roots) assign(root, undefined);

  // Nodes only reachable through a parentId cycle: promote the first one of
  // each cycle to a root so it still renders.
  for (const node of byId.values()) {
    if (visited.has(node)) continue;
    node.children = node.children.filter(c => !visited.has(c));
    roots.push(node);
    assign(node, undefined);
  }

  return roots.sort(compareSiblings);
}

const isFolded = (n: TreeNode) => n.collapsed && n.children.length > 0;

/** Tidy-tree vertical placement. Returns the y just below the subtree. */
function placeSubtree(node: TreeNode, top: number): number {
  if (node.children.length === 0 || isFolded(node)) {
    node.y = top;
    return top + NODE_H;
  }
  let cursor = top;
  node.children.forEach((child, i) => {
    if (i > 0) {
      const prev = node.children[i - 1];
      const branchy = (prev.children.length > 0 && !isFolded(prev))
        || (child.children.length > 0 && !isFolded(child));
      cursor += branchy ? BRANCH_GAP : LEAF_GAP;
    }
    cursor = placeSubtree(child, cursor);
  });
  const first = node.children[0].y;
  const last = node.children[node.children.length - 1].y;
  node.y = (first + last) / 2;
  return cursor;
}

/** Visit visible nodes (does not descend into folded subtrees). */
function walkVisible(nodes: TreeNode[], visit: (n: TreeNode) => void): void {
  for (const n of nodes) {
    visit(n);
    if (!isFolded(n)) walkVisible(n.children, visit);
  }
}

type WorkCounts = Map<string, { done: number; total: number }>;

/** Fill `info` for a subtree and return its work-item counts (excluding itself). */
function describe(
  node: TreeNode,
  visible: boolean,
  info: Map<string, MindmapNodeInfo>,
  place: { depth: number; posInSet: number; setSize: number },
): { descendants: number; work: WorkCounts } {
  const work: WorkCounts = new Map();
  let descendants = 0;
  const childVisible = visible && !isFolded(node);
  node.children.forEach((child, i) => {
    const sub = describe(child, childVisible, info, { depth: place.depth + 1, posInSet: i + 1, setSize: node.children.length });
    descendants += 1 + sub.descendants;
    const type = child.artifact.type;
    const own = work.get(type) ?? { done: 0, total: 0 };
    own.total += 1;
    if (DONE_STATUSES.has(child.artifact.status)) own.done += 1;
    work.set(type, own);
    for (const [t, c] of sub.work) {
      const acc = work.get(t) ?? { done: 0, total: 0 };
      work.set(t, { done: acc.done + c.done, total: acc.total + c.total });
    }
  });

  let progress: MindmapProgress | undefined;
  for (const { type, unit } of PROGRESS_UNITS) {
    const c = work.get(type);
    if (c && c.total > 0) { progress = { ...c, unit }; break; }
  }

  info.set(node.artifact.id, {
    parentId: node.parent?.artifact.id,
    childIds: node.children.map(c => c.artifact.id),
    descendantCount: descendants,
    collapsed: isFolded(node),
    visible,
    progress,
    ...place,
  });
  return { descendants, work };
}

function columnHeaders(
  typeCounts: Map<number, Map<string, number>>,
  columnX: (col: number) => number,
): MindmapColumn[] {
  const MAX_LABELS = 3;
  return [...typeCounts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, counts]) => {
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const names = ranked.slice(0, MAX_LABELS).map(([t]) => typeLabel(t));
      const extra = ranked.length - MAX_LABELS;
      const dominant = ranked[0][0];
      return {
        index,
        x: columnX(index),
        y: ROOT_Y - HEADER_OFFSET,
        width: NODE_W,
        label: extra > 0 ? `${names.join(' · ')} +${extra}` : names.join(' · '),
        count: ranked.reduce((sum, [, c]) => sum + c, 0),
        phase: TYPE_LEVELS[dominant]?.phase ?? 'details',
      };
    });
}

/**
 * Compute the mind-map: positioned copies of the visible artifacts, one
 * header per occupied column, and structural info for every artifact.
 * Input artifacts are not mutated.
 */
export function computeMindmap(artifacts: Artifact[], options: MindmapOptions = {}): MindmapLayout {
  const info = new Map<string, MindmapNodeInfo>();
  if (artifacts.length === 0) return { nodes: [], columns: [], groups: [], info };

  const forest = buildForest(artifacts, options.collapsed ?? new Set());
  forest.forEach((root, i) => describe(root, true, info, { depth: 1, posInSet: i + 1, setSize: forest.length }));

  // Parentless documents outside the hierarchy get their own grid.
  const isLoose = (n: TreeNode) => !isHierarchyType(n.artifact.type) && n.children.length === 0;
  const roots = forest.filter(n => !isLoose(n));
  const loose = forest.filter(isLoose).sort((a, b) => a.order - b.order);

  // Compress levels so empty levels (e.g. no PRD) don't leave blank columns.
  const usedLevels = new Set<number>();
  walkVisible(roots, n => usedLevels.add(n.level));
  const columnOf = new Map([...usedLevels].sort((a, b) => a - b).map((lvl, i) => [lvl, i]));
  const columnX = (col: number) => ROOT_X + col * (NODE_W + LEVEL_GAP);

  let cursor = ROOT_Y;
  roots.forEach((root, i) => {
    if (i > 0) cursor += ROOT_GAP;
    cursor = placeSubtree(root, cursor);
  });

  const nodes: Artifact[] = [];
  const typeCounts = new Map<number, Map<string, number>>();
  walkVisible(roots, n => {
    const col = columnOf.get(n.level)!;
    nodes.push({
      ...n.artifact,
      position: { x: columnX(col), y: n.y },
      size: { width: NODE_W, height: NODE_H },
    });
    const counts = typeCounts.get(col) ?? new Map<string, number>();
    counts.set(n.artifact.type, (counts.get(n.artifact.type) ?? 0) + 1);
    typeCounts.set(col, counts);
  });

  const groups: MindmapGroup[] = [];
  if (loose.length > 0) {
    const perRow = Math.max(MIN_LOOSE_PER_ROW, columnOf.size);
    const top = roots.length > 0 ? cursor + ROOT_GAP + HEADER_OFFSET : ROOT_Y;
    loose.forEach((n, i) => {
      nodes.push({
        ...n.artifact,
        position: { x: columnX(i % perRow), y: top + Math.floor(i / perRow) * (NODE_H + BRANCH_GAP) },
        size: { width: NODE_W, height: NODE_H },
      });
    });
    const cols = Math.min(perRow, loose.length);
    groups.push({
      label: 'Other artifacts',
      count: loose.length,
      x: ROOT_X,
      y: top - HEADER_OFFSET,
      width: columnX(cols - 1) + NODE_W - ROOT_X,
    });
  }

  return { nodes, columns: columnHeaders(typeCounts, columnX), groups, info };
}

/** Positioned artifacts only — kept for callers that don't render headers. */
export function computeMindmapLayout(artifacts: Artifact[]): Artifact[] {
  return computeMindmap(artifacts).nodes;
}

export const LAYOUT_CONSTANTS = {
  NODE_W,
  NODE_H,
  LEVEL_GAP,
  LEAF_GAP,
  BRANCH_GAP,
  ROOT_GAP,
  ROOT_X,
  ROOT_Y,
  HEADER_OFFSET,
} as const;
