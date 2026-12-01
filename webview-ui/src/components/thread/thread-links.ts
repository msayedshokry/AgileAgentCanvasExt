/**
 * Which of a card's relation lists the thread can edit, and how a change is
 * saved. Each editor returns the updates to send: only the changed field,
 * because a card's metadata also carries computed fields.
 *   story       — Depends on (dependencies.blockedBy), Traces to (requirementRefs)
 *   epic        — Depends on (dependencies), Traces to (functionalRequirements)
 *   requirement, NFR, additional requirement — Traced by: adds / removes it
 *                 in each story's requirementRefs
 * Pure (tested without React).
 */
import type { Artifact } from '../../types';

export interface LinkUpdate { id: string; updates: Partial<Artifact> }

export interface LinkEditor {
  /** Ids the list may remove (the field's own entries). */
  ids: string[];
  candidates: Artifact[];
  addLabel: string;
  /** The updates that make the field equal `next`. */
  save: (next: string[]) => LinkUpdate[];
  /** A warning for a candidate; `blocked` ones can't be added. */
  noteFor?: (candidate: Artifact) => CandidateNote | undefined;
}

export interface CandidateNote { text: string; blocked?: boolean }

export interface LinkEditors { dependsOn?: LinkEditor; tracesTo?: LinkEditor; tracedBy?: LinkEditor }

/** Card types a story's requirementRefs can name. */
const REQUIREMENT_TYPES: ReadonlySet<Artifact['type']> = new Set(['requirement', 'nfr', 'additional-req']);

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const meta = (a: Artifact): Record<string, unknown> => (a.metadata ?? {}) as Record<string, unknown>;
const patch = (id: string, fields: Record<string, unknown>): LinkUpdate => ({ id, updates: { metadata: fields as Artifact['metadata'] } });

/**
 * What a card depends on, as stored: a story's blockedBy, an epic's
 * dependencies. Not the canvas arrows, which also draw "related" links and
 * reversed "blocks" entries (following those flagged false cycles).
 */
function storedDependencies(a: Artifact): string[] {
  if (a.type === 'story') return storyBlockedBy(a);
  if (a.type === 'epic') return strings(meta(a).dependencies);
  return [];
}

/** `from` depends on `target`, directly or through other cards. */
export function dependsOn(all: readonly Artifact[], from: string, target: string): boolean {
  return dependentsOf(all, target).has(from);
}

/**
 * Every card that depends on `target`, directly or through others: one walk
 * over reversed edges, so checking all candidates of a picker is linear in
 * the project, not quadratic.
 */
export function dependentsOf(all: readonly Artifact[], target: string): Set<string> {
  const dependents = new Map<string, string[]>();
  for (const a of all) {
    for (const dep of storedDependencies(a)) dependents.set(dep, [...(dependents.get(dep) ?? []), a.id]);
  }
  const out = new Set<string>();
  const stack = [target];
  while (stack.length) {
    for (const d of dependents.get(stack.pop()!) ?? []) {
      if (!out.has(d)) { out.add(d); stack.push(d); }
    }
  }
  return out;
}

/** Position of each epic in the plan (card order). */
function epicOrder(all: readonly Artifact[]): Map<string, number> {
  return new Map(all.filter(a => a.type === 'epic').map((e, i) => [e.id, i]));
}

/** Cycle (blocked) or a later epic (a warning), for a dependency `card` → `candidate`. */
function dependencyNote(card: Artifact, all: readonly Artifact[], epicOf: (a: Artifact) => string | undefined) {
  const order = epicOrder(all);
  const cycle = dependentsOf(all, card.id);
  return (candidate: Artifact): CandidateNote | undefined => {
    if (cycle.has(candidate.id)) return { text: 'would make a cycle', blocked: true };
    const mine = order.get(epicOf(card) ?? '');
    const theirs = order.get(epicOf(candidate) ?? '');
    if (mine !== undefined && theirs !== undefined && theirs > mine) return { text: 'in a later epic' };
    return undefined;
  };
}

/**
 * A story's dependencies may be stored as a plain list of story ids or as
 * { blockedBy, blocks, relatedStories } (both allowed by the schema); the
 * blockedBy entries in either case.
 */
function blockedByRaw(a: Artifact): unknown[] {
  const deps = meta(a).dependencies;
  if (Array.isArray(deps)) return deps;
  const blockedBy = (deps as { blockedBy?: unknown } | undefined)?.blockedBy;
  return Array.isArray(blockedBy) ? blockedBy : [];
}

function storyBlockedBy(a: Artifact): string[] {
  return blockedByRaw(a)
    .map(d => (typeof d === 'string' ? d : (d as { storyId?: unknown } | null)?.storyId))
    .filter((d): d is string => typeof d === 'string' && d.length > 0);
}

/**
 * The blockedBy list for `next` ids, in the story schema's shape: entries
 * already there are kept as they are (title, status, reason), new ones are
 * { storyId, title }.
 */
function blockedByEntries(card: Artifact, all: Artifact[], next: string[]): unknown[] {
  // A plain id list becomes objects, as the object form requires.
  const existing = blockedByRaw(card).map(d => (typeof d === 'string' ? { storyId: d } : d));
  const idOf = (d: unknown) => (typeof d === 'string' ? d : (d as { storyId?: unknown } | null)?.storyId);
  return next.map(id => existing.find(d => idOf(d) === id)
    ?? { storyId: id, ...(all.find(a => a.id === id)?.title ? { title: all.find(a => a.id === id)!.title } : {}) });
}

function storyEditors(card: Artifact, all: Artifact[]): LinkEditors {
  // Keep blocks / relatedStories; a plain id list (or anything odd) has none to keep.
  const raw = meta(card).dependencies;
  const deps = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    dependsOn: {
      ids: storyBlockedBy(card), addLabel: 'Add a story it depends on',
      candidates: all.filter(a => a.type === 'story' && a.id !== card.id),
      save: next => [patch(card.id, { dependencies: { ...deps, blockedBy: blockedByEntries(card, all, next) } })],
      noteFor: dependencyNote(card, all, a => a.parentId),
    },
    tracesTo: {
      ids: strings(meta(card).requirementRefs), addLabel: 'Add a requirement it implements',
      candidates: all.filter(a => REQUIREMENT_TYPES.has(a.type)),
      save: next => [patch(card.id, { requirementRefs: next })],
    },
  };
}

/** Which epic field holds a requirement of each type. */
const EPIC_FIELD: Partial<Record<Artifact['type'], string>> = {
  requirement: 'functionalRequirements', nfr: 'nonFunctionalRequirements', 'additional-req': 'additionalRequirements',
};
const EPIC_FIELDS = ['functionalRequirements', 'nonFunctionalRequirements', 'additionalRequirements'];

function epicEditors(card: Artifact, all: Artifact[]): LinkEditors {
  const typeOf = new Map(all.map(a => [a.id, a.type]));
  const current = Object.fromEntries(EPIC_FIELDS.map(f => [f, strings(meta(card)[f])]));
  return {
    dependsOn: {
      ids: strings(meta(card).dependencies), addLabel: 'Add an epic it depends on',
      candidates: all.filter(a => a.type === 'epic' && a.id !== card.id),
      save: next => [patch(card.id, { dependencies: next })],
      noteFor: dependencyNote(card, all, a => a.id),
    },
    tracesTo: {
      ids: EPIC_FIELDS.flatMap(f => current[f]), addLabel: 'Add a requirement it delivers',
      candidates: all.filter(a => REQUIREMENT_TYPES.has(a.type)),
      save: next => {
        // Each id goes to its type's field; an unknown id stays in the field it was in.
        const fieldOf = (id: string) => EPIC_FIELD[typeOf.get(id) as Artifact['type']]
          ?? EPIC_FIELDS.find(f => current[f].includes(id)) ?? 'functionalRequirements';
        const fields = Object.fromEntries(EPIC_FIELDS.map(f => [f, next.filter(id => fieldOf(id) === f)]));
        const changed = Object.fromEntries(EPIC_FIELDS.filter(f => fields[f].join() !== current[f].join()).map(f => [f, fields[f]]));
        return Object.keys(changed).length ? [patch(card.id, changed)] : [];
      },
    },
  };
}

/** A requirement's "Traced by": the stories naming it in requirementRefs. */
function requirementEditors(card: Artifact, all: Artifact[]): LinkEditors {
  const stories = all.filter(a => a.type === 'story');
  const naming = stories.filter(s => strings(meta(s).requirementRefs).includes(card.id));
  return {
    tracedBy: {
      ids: naming.map(s => s.id), addLabel: 'Add a story that implements it', candidates: stories,
      save: next => {
        const added = stories.filter(s => next.includes(s.id) && !naming.includes(s));
        const removed = naming.filter(s => !next.includes(s.id));
        return [
          ...added.map(s => patch(s.id, { requirementRefs: [...strings(meta(s).requirementRefs), card.id] })),
          ...removed.map(s => patch(s.id, { requirementRefs: strings(meta(s).requirementRefs).filter(r => r !== card.id) })),
        ];
      },
    },
  };
}

export function linkEditors(card: Artifact, all: Artifact[]): LinkEditors {
  if (card.type === 'story') return storyEditors(card, all);
  if (card.type === 'epic') return epicEditors(card, all);
  if (REQUIREMENT_TYPES.has(card.type)) return requirementEditors(card, all);
  return {};
}
