/**
 * Undo for edits made in the Thread. Each edit records how to put the card
 * back: the previous value of every top-level field and metadata field it
 * changed (metadata is patched, so only those keys are restored).
 * Pure (tested without React).
 */
import type { Artifact } from '../../types';

export interface UndoEntry {
  /** The card the edit was made on: undo only offers the open card's edits. */
  cardId: string;
  /** What the edit was, e.g. "status of S-1.2". */
  label: string;
  /** The card the edit changed (a requirement's links live on its stories); defaults to cardId. */
  targetId?: string;
  /** The edit itself: undo is refused once that card no longer shows it (changed since). */
  after?: Partial<Artifact>;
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
    const next = updates.metadata as Record<string, unknown>;
    // A field that wasn't there goes back to empty, not undefined: undefined is
    // dropped when the message is serialized, so the undo would do nothing.
    inverse.metadata = Object.fromEntries(Object.keys(next).map(k => [k, before[k] === undefined ? emptyLike(next[k]) : before[k]]));
  }
  return inverse as Partial<Artifact>;
}

function emptyLike(v: unknown): unknown {
  if (Array.isArray(v)) return [];
  if (v && typeof v === 'object') return {};
  return typeof v === 'string' ? '' : null;
}

/** JSON with object keys sorted: the store may hand back the same data with keys in another order. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);

/** The card still shows the edit `after` (nobody changed those fields since). */
export function stillAsEdited(card: Artifact, after: Partial<Artifact>): boolean {
  const meta = (card.metadata ?? {}) as Record<string, unknown>;
  return Object.entries(after).every(([key, value]) => (key === 'metadata'
    ? Object.entries(value as Record<string, unknown>).every(([k, v]) => same(meta[k], v))
    : same(card[key as keyof Artifact], value)));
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
