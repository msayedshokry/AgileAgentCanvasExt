/**
 * Data model for the 3D corpus view, kept free of three.js / React so it can
 * be unit-tested: which nodes and links exist, what each node's status and
 * validation gaps are, and how a node should look in a given view state.
 */
import type { Artifact } from '../types';
import { hierarchyLevel } from './mindmap-layout';

export const PHASE_COLORS = ['#ab47bc', '#4fc3f7', '#ff9800', '#4caf50'] as const;
/** Deeper tones for light themes (match the legend's Light+ overrides, >= 3:1 on white). */
export const LIGHT_PHASE_COLORS = ['#8e24aa', '#0e7490', '#b45309', '#15803D'] as const;
export const PHASE_NAMES = ['Discovery', 'Planning', 'Solutioning', 'Implementation'] as const;

const DISCOVERY = new Set<string>(['product-brief', 'vision']);
const PLANNING = new Set<string>(['prd', 'requirement', 'nfr', 'additional-req', 'risk']);
const SOLUTIONING = new Set<string>(['architecture', 'architecture-decision', 'system-component']);

/** Phase index (0–3) for an artifact type; everything else is implementation. */
export function typeToPhase(type: Artifact['type']): number {
  if (DISCOVERY.has(type)) return 0;
  if (PLANNING.has(type)) return 1;
  if (SOLUTIONING.has(type)) return 2;
  return 3;
}

export type StatusKind = 'done' | 'active' | 'blocked' | 'open';

const DONE = new Set<string>(['done', 'complete', 'completed', 'approved', 'accepted', 'passed']);
const ACTIVE = new Set<string>(['in-progress', 'in_progress', 'implementing', 'in-review', 'review', 'ready-for-review']);
const BLOCKED = new Set<string>(['blocked', 'failed', 'rejected']);

/** Collapse the many artifact statuses into four the view can colour. */
export function statusKind(status: string | undefined): StatusKind {
  if (!status) return 'open';
  if (DONE.has(status)) return 'done';
  if (BLOCKED.has(status)) return 'blocked';
  if (ACTIVE.has(status)) return 'active';
  return 'open';
}

export const STATUS_COLORS: Record<StatusKind, string> = {
  done: '#4caf50',
  active: '#29b6f6',
  blocked: '#ef5350',
  open: '#9e9e9e',
};
const LIGHT_STATUS_COLORS: Record<StatusKind, string> = {
  done: '#15803D',
  active: '#0e7490',
  blocked: '#b91c1c',
  open: '#6b6b6b',
};
export const statusColor = (kind: StatusKind, light = false) => (light ? LIGHT_STATUS_COLORS : STATUS_COLORS)[kind];
export const phaseColor = (phase: number, light = false) => (light ? LIGHT_PHASE_COLORS : PHASE_COLORS)[phase];

export const STATUS_NAMES: Record<StatusKind, string> = {
  done: 'Done',
  active: 'In progress',
  blocked: 'Blocked / failed',
  open: 'Not started',
};

export type GapLevel = 'error' | 'warning' | null;
export const GAP_COLORS = { error: '#c62828', warning: '#ffb300' } as const;

export interface CorpusNode {
  id: string;
  name: string;
  type: Artifact['type'];
  phase: number;
  /** Hierarchy level (0 = briefs … 6 = tasks) used for the left-to-right band. */
  level: number;
  color: string;
  /** Status ring colour for the current theme. */
  ringColor: string;
  status: string;
  statusKind: StatusKind;
  gap: GapLevel;
  gapMessages: string[];
  /** Imported test results covering the card. */
  tests?: Artifact['tests'];
  /** Files implementing a story. */
  codeFiles: number;
  /** UX journeys / wireframes covering the card. */
  ux: string[];
  /** The card's Next Up step, if the process says it is next. */
  nextUp?: Artifact['nextUp'];
  /** Relative size: structural artifacts are larger. */
  val: number;
}

export type LinkKind = 'hierarchy' | 'dependency' | 'trace';

export interface CorpusLink {
  source: string;
  target: string;
  kind: LinkKind;
}

const BIG_TYPES = new Set<string>(['epic', 'prd', 'architecture', 'vision', 'product-brief']);
/** Level for types outside the hierarchy, by phase (documents sit with their phase). */
const PHASE_FALLBACK_LEVEL = [0, 2, 3, 5] as const;

/** Build nodes and de-duplicated links from the artifacts. */
export function buildCorpusGraph(
  artifacts: readonly Artifact[],
  options: { light?: boolean } = {},
): { nodes: CorpusNode[]; links: CorpusLink[] } {
  const light = !!options.light;
  const nodes: CorpusNode[] = artifacts.map(a => {
    const phase = typeToPhase(a.type);
    const v = a.validation;
    const gap: GapLevel = v && v.errors > 0 ? 'error' : v && v.warnings > 0 ? 'warning' : null;
    const kind = statusKind(a.status);
    return {
      id: a.id,
      name: a.title || a.id,
      type: a.type,
      phase,
      level: hierarchyLevel(a.type) ?? PHASE_FALLBACK_LEVEL[phase],
      color: phaseColor(phase, light),
      ringColor: statusColor(kind, light),
      status: a.status,
      statusKind: kind,
      gap,
      gapMessages: v?.messages ?? [],
      tests: a.tests,
      codeFiles: a.code?.files ?? 0,
      ux: a.ux ?? [],
      nextUp: a.nextUp,
      val: BIG_TYPES.has(a.type) ? 14 : 6,
    };
  });

  const ids = new Set(nodes.map(n => n.id));
  const links: CorpusLink[] = [];
  const seen = new Set<string>();
  const add = (source: string, target: string, kind: LinkKind) => {
    if (source === target || !ids.has(source) || !ids.has(target)) return;
    const key = [source, target].sort().join('\u0000');
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ source, target, kind });
  };
  // Hierarchy first, so a dependency that duplicates a parent link is dropped.
  for (const a of artifacts) if (a.parentId) add(a.parentId, a.id, 'hierarchy');
  for (const a of artifacts) for (const dep of a.dependencies ?? []) add(dep, a.id, 'dependency');
  // Relation fields (story → requirement, test → story, …) the extension traced.
  for (const a of artifacts) for (const target of a.links ?? []) add(a.id, target, 'trace');
  return { nodes, links };
}

/** Ids whose title or id contains the query (case-insensitive); null when the query is blank. */
export function searchMatches(artifacts: readonly Artifact[], query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return new Set(artifacts.filter(a => (a.title || '').toLowerCase().includes(q) || a.id.toLowerCase().includes(q)).map(a => a.id));
}

export interface NodeLook {
  color: string;
  /** Mesh scale multiplier. */
  scale: number;
  /** 0–1; dimmed nodes fade. */
  opacity: number;
}

const DIM_COLOR = '#3c3c3c';
const LIGHT_DIM_COLOR = '#d6d6d6';

/**
 * How a node looks given the selection and active search. One function for
 * both, so selection and search can never disagree about a node's colour.
 */
export function nodeLook(
  node: Pick<CorpusNode, 'id' | 'color'>,
  selectedId: string | null,
  matches: ReadonlySet<string> | null,
  light = false,
): NodeLook {
  if (node.id === selectedId) return { color: light ? '#111111' : '#ffffff', scale: 1.5, opacity: 1 };
  if (matches && !matches.has(node.id)) return { color: light ? LIGHT_DIM_COLOR : DIM_COLOR, scale: 0.8, opacity: 0.15 };
  if (matches) return { color: node.color, scale: 1.6, opacity: 1 };
  return { color: node.color, scale: 1, opacity: 1 };
}

/** rgba() string for a link, by kind and whether the search dims it. */
export function linkColor(kind: LinkKind, srcMatched: boolean, tgtMatched: boolean, searching: boolean, light = false): string {
  if (searching && !srcMatched && !tgtMatched) return light ? 'rgba(160,160,160,0.15)' : 'rgba(90,90,90,0.12)';
  const alpha = searching && !(srcMatched && tgtMatched) ? 0.3 : kind === 'hierarchy' ? 0.55 : 0.8;
  if (kind === 'trace') return light ? `rgba(14,116,144,${alpha * 0.7})` : `rgba(79,195,247,${alpha * 0.6})`;
  if (light) return kind === 'hierarchy' ? `rgba(90,90,90,${alpha})` : `rgba(180,83,9,${alpha})`;
  return kind === 'hierarchy' ? `rgba(190,190,190,${alpha})` : `rgba(255,179,0,${alpha})`;
}

export type ExtraFlag = 'next-up' | 'failing-tests';

export interface LegendFilter {
  phases: ReadonlySet<number>;
  statuses: ReadonlySet<StatusKind>;
  gaps: ReadonlySet<Exclude<GapLevel, null>>;
  extras: ReadonlySet<ExtraFlag>;
}

export const EMPTY_LEGEND_FILTER: LegendFilter = { phases: new Set(), statuses: new Set(), gaps: new Set(), extras: new Set() };

function hasFlag(n: CorpusNode, flag: ExtraFlag): boolean {
  return flag === 'next-up' ? !!n.nextUp : (n.tests?.failed ?? 0) > 0;
}

/**
 * Nodes picked by the clickable legend: OR within a group (Done or Blocked),
 * AND across groups (Blocked in Implementation). Null when nothing is picked.
 */
export function legendMatches(nodes: readonly CorpusNode[], f: LegendFilter): Set<string> | null {
  if (f.phases.size + f.statuses.size + f.gaps.size + f.extras.size === 0) return null;
  return new Set(nodes.filter(n =>
    (f.phases.size === 0 || f.phases.has(n.phase))
    && (f.statuses.size === 0 || f.statuses.has(n.statusKind))
    && (f.gaps.size === 0 || (n.gap !== null && f.gaps.has(n.gap)))
    && (f.extras.size === 0 || [...f.extras].some(x => hasFlag(n, x)))).map(n => n.id));
}

/** Intersection of optional id sets (null means "no constraint"). */
export function intersectMatches(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): ReadonlySet<string> | null {
  if (!a) return b;
  if (!b) return a;
  return new Set([...a].filter(id => b.has(id)));
}

/** Text for the hover tooltip (title, type, status, validation findings). */
export function nodeTooltip(node: CorpusNode): string {
  const lines = [node.name, `${node.type} · ${STATUS_NAMES[node.statusKind]} (${node.status})`];
  if (node.nextUp) lines.push(`Next up #${node.nextUp.rank}: ${node.nextUp.step} (${node.nextUp.role})`);
  if (node.tests) lines.push(`Tests: ${node.tests.passed} passed, ${node.tests.failed} failed of ${node.tests.total}`);
  if (node.codeFiles > 0) lines.push(`Code: ${node.codeFiles} file${node.codeFiles === 1 ? '' : 's'}`);
  if (node.ux.length > 0) lines.push(`UX: ${node.ux.join(', ')}`);
  if (node.gapMessages.length > 0) lines.push(...node.gapMessages.map(m => `• ${m}`));
  return lines.join('\n');
}

/** Above this many nodes, only structural artifacts get floating labels. */
export const LABEL_ALL_LIMIT = 150;
/** Above this many dependency links, the moving particles are switched off. */
export const PARTICLE_LIMIT = 300;

export function shouldLabel(node: Pick<CorpusNode, 'type'>, nodeCount: number): boolean {
  return nodeCount <= LABEL_ALL_LIMIT || BIG_TYPES.has(node.type) || node.type === 'requirement';
}

const LEVEL_COUNT = 7;
/**
 * Target x for a hierarchy level. Levels run brief → tasks, so the bands
 * still read Discovery → Implementation, but epics, stories and tasks get
 * their own bands instead of piling into one implementation column.
 */
export function levelX(level: number, nodeCount = 0): number {
  return (level - (LEVEL_COUNT - 1) / 2) * bandSpacing(nodeCount);
}

/** Bands widen with graph size so repulsion between many nodes can't merge them. */
export function bandSpacing(nodeCount: number): number {
  const MIN = 90;
  const PER_SQRT_NODE = 12;
  return Math.max(MIN, Math.round(Math.sqrt(nodeCount) * PER_SQRT_NODE));
}
