/**
 * Data model for the 3D corpus view, kept free of three.js / React so it can
 * be unit-tested: which nodes and links exist, what each node's status and
 * validation gaps are, and how a node should look in a given view state.
 */
import type { Artifact } from '../types';

export const PHASE_COLORS = ['#ab47bc', '#4fc3f7', '#ff9800', '#4caf50'] as const;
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
  color: string;
  status: string;
  statusKind: StatusKind;
  gap: GapLevel;
  gapMessages: string[];
  /** Relative size: structural artifacts are larger. */
  val: number;
}

export type LinkKind = 'hierarchy' | 'dependency';

export interface CorpusLink {
  source: string;
  target: string;
  kind: LinkKind;
}

const BIG_TYPES = new Set<string>(['epic', 'prd', 'architecture', 'vision', 'product-brief']);

/** Build nodes and de-duplicated links from the artifacts. */
export function buildCorpusGraph(artifacts: readonly Artifact[]): { nodes: CorpusNode[]; links: CorpusLink[] } {
  const nodes: CorpusNode[] = artifacts.map(a => {
    const phase = typeToPhase(a.type);
    const v = a.validation;
    const gap: GapLevel = v && v.errors > 0 ? 'error' : v && v.warnings > 0 ? 'warning' : null;
    return {
      id: a.id,
      name: a.title || a.id,
      type: a.type,
      phase,
      color: PHASE_COLORS[phase],
      status: a.status,
      statusKind: statusKind(a.status),
      gap,
      gapMessages: v?.messages ?? [],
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

/**
 * How a node looks given the selection and active search. One function for
 * both, so selection and search can never disagree about a node's colour.
 */
export function nodeLook(node: Pick<CorpusNode, 'id' | 'color'>, selectedId: string | null, matches: ReadonlySet<string> | null): NodeLook {
  if (node.id === selectedId) return { color: '#ffffff', scale: 1.5, opacity: 1 };
  if (matches && !matches.has(node.id)) return { color: DIM_COLOR, scale: 1, opacity: 0.35 };
  if (matches) return { color: node.color, scale: 1.25, opacity: 1 };
  return { color: node.color, scale: 1, opacity: 1 };
}

/** rgba() string for a link, by kind and whether the search dims it. */
export function linkColor(kind: LinkKind, srcMatched: boolean, tgtMatched: boolean, searching: boolean): string {
  if (searching && !srcMatched && !tgtMatched) return 'rgba(90,90,90,0.12)';
  const alpha = searching && !(srcMatched && tgtMatched) ? 0.3 : kind === 'hierarchy' ? 0.55 : 0.8;
  return kind === 'hierarchy' ? `rgba(190,190,190,${alpha})` : `rgba(255,179,0,${alpha})`;
}

/** Text for the hover tooltip (title, type, status, validation findings). */
export function nodeTooltip(node: CorpusNode): string {
  const lines = [node.name, `${node.type} · ${STATUS_NAMES[node.statusKind]} (${node.status})`];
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

/** Target x for each phase, so the layout reads Discovery → Implementation left to right. */
export function phaseX(phase: number): number {
  const SPACING = 140;
  return (phase - (PHASE_COLORS.length - 1) / 2) * SPACING;
}
