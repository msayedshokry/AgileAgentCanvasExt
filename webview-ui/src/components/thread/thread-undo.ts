/**
 * Undo for edits made in the Thread. Each edit records how to put the card
 * back: the previous value of every top-level field and metadata field it
 * changed (metadata is patched, so only those keys are restored).
 * Pure (tested without React).
 */
import type { Artifact } from '../../types';

export interface UndoEntry {
  /** What the edit was, e.g. "status of S-1.2". */
  label: string;
  undo: () => void;
}

export const MAX_UNDO = 20;

/** The updates that restore `card` to how it was before `updates`. */
export function inverseOf(card: Artifact, updates: Partial<Artifact>): Partial<Artifact> {
  const inverse: Record<string, unknown> = {};
  for (const key of Object.keys(updates) as (keyof Artifact)[]) {
    if (key === 'metadata') continue;
    inverse[key] = card[key];
  }
  if (updates.metadata) {
    const before = (card.metadata ?? {}) as Record<string, unknown>;
    // A field that wasn't there goes back to undefined (the store drops it).
    inverse.metadata = Object.fromEntries(Object.keys(updates.metadata).map(k => [k, before[k]]));
  }
  return inverse as Partial<Artifact>;
}

/** A short description of what `updates` change on `card`. */
export function editLabel(card: Artifact, updates: Partial<Artifact>): string {
  const fields = [
    ...Object.keys(updates).filter(k => k !== 'metadata'),
    ...Object.keys(updates.metadata ?? {}),
  ];
  const named: Record<string, string> = {
    acceptanceCriteria: 'acceptance criteria', requirementRefs: 'requirement links', functionalRequirements: 'requirement links',
    nonFunctionalRequirements: 'requirement links', additionalRequirements: 'requirement links', dependencies: 'dependencies',
  };
  const what = [...new Set(fields.map(f => named[f] ?? f))].join(', ');
  return `${what} of ${card.id}`;
}
