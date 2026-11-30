// ─── Fields the canvas adds to a card that the artifact must not store ──────
// The canvas builds a card's metadata from the artifact plus a few computed
// fields: a story's epic title and covering test cases; an epic's story
// roll-ups and the canvas geometry of its sub-groups.
// The card page and the Thread send that metadata back on save; without this
// filter the computed fields were written into the story's JSON file.

import type { ArtifactChanges } from './reducer-types';

const CARD_ONLY: Readonly<Record<string, readonly string[]>> = {
  story: ['epicTitle', 'testCases'],
  epic: ['totalStoryPoints', 'doneStoryCount', 'totalStoryCount', 'subGroups'],
};

/** `changes` without the card-only metadata fields of its type (a new object; unchanged when there are none). */
export function withoutCardOnlyFields(artifactType: string, changes: ArtifactChanges): ArtifactChanges {
  const drop = CARD_ONLY[artifactType];
  const meta = (changes as { metadata?: unknown } | undefined)?.metadata;
  if (!drop || !meta || typeof meta !== 'object') return changes;
  if (!drop.some(k => k in (meta as Record<string, unknown>))) return changes;
  const kept = Object.fromEntries(Object.entries(meta as Record<string, unknown>).filter(([k]) => !drop.includes(k)));
  return { ...changes, metadata: kept } as ArtifactChanges;
}
