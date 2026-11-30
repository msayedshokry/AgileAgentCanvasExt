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
}

export interface LinkEditors { dependsOn?: LinkEditor; tracesTo?: LinkEditor; tracedBy?: LinkEditor }

/** Card types a story's requirementRefs can name. */
const REQUIREMENT_TYPES: ReadonlySet<Artifact['type']> = new Set(['requirement', 'nfr', 'additional-req']);

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const meta = (a: Artifact): Record<string, unknown> => (a.metadata ?? {}) as Record<string, unknown>;
const patch = (id: string, fields: Record<string, unknown>): LinkUpdate => ({ id, updates: { metadata: fields as Artifact['metadata'] } });

function storyBlockedBy(a: Artifact): string[] {
  const deps = meta(a).dependencies as { blockedBy?: unknown } | undefined;
  return (Array.isArray(deps?.blockedBy) ? deps!.blockedBy as unknown[] : [])
    .map(d => (typeof d === 'string' ? d : (d as { storyId?: unknown } | null)?.storyId))
    .filter((d): d is string => typeof d === 'string' && d.length > 0);
}

/**
 * The blockedBy list for `next` ids, in the story schema's shape: entries
 * already there are kept as they are (title, status, reason), new ones are
 * { storyId, title }.
 */
function blockedByEntries(card: Artifact, all: Artifact[], next: string[]): unknown[] {
  const deps = meta(card).dependencies as { blockedBy?: unknown } | undefined;
  const existing = Array.isArray(deps?.blockedBy) ? deps!.blockedBy as unknown[] : [];
  const idOf = (d: unknown) => (typeof d === 'string' ? d : (d as { storyId?: unknown } | null)?.storyId);
  return next.map(id => existing.find(d => idOf(d) === id)
    ?? { storyId: id, ...(all.find(a => a.id === id)?.title ? { title: all.find(a => a.id === id)!.title } : {}) });
}

function storyEditors(card: Artifact, all: Artifact[]): LinkEditors {
  const deps = (meta(card).dependencies ?? {}) as Record<string, unknown>;
  return {
    dependsOn: {
      ids: storyBlockedBy(card), addLabel: 'Add a story it depends on',
      candidates: all.filter(a => a.type === 'story' && a.id !== card.id),
      save: next => [patch(card.id, { dependencies: { ...deps, blockedBy: blockedByEntries(card, all, next) } })],
    },
    tracesTo: {
      ids: strings(meta(card).requirementRefs), addLabel: 'Add a requirement it implements',
      candidates: all.filter(a => REQUIREMENT_TYPES.has(a.type)),
      save: next => [patch(card.id, { requirementRefs: next })],
    },
  };
}

function epicEditors(card: Artifact, all: Artifact[]): LinkEditors {
  return {
    dependsOn: {
      ids: strings(meta(card).dependencies), addLabel: 'Add an epic it depends on',
      candidates: all.filter(a => a.type === 'epic' && a.id !== card.id),
      save: next => [patch(card.id, { dependencies: next })],
    },
    tracesTo: {
      ids: strings(meta(card).functionalRequirements), addLabel: 'Add a requirement it delivers',
      candidates: all.filter(a => a.type === 'requirement'),
      save: next => [patch(card.id, { functionalRequirements: next })],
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
