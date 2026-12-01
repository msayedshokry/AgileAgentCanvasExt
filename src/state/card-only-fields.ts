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
  // Renamed copies of the stored `status`, shown on the card.
  requirement: ['requirementStatus'],
  risk: ['riskStatus'],
};

/** Card-only only with this exact value (a canvas marker), else a real field. */
const CARD_MARKERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  risk: { source: 'bmm-risks' },
};

/** `changes` without the card-only metadata fields of its type (a new object; unchanged when there are none). */
export function withoutCardOnlyFields(artifactType: string, changes: ArtifactChanges): ArtifactChanges {
  const drop = CARD_ONLY[artifactType] ?? [];
  const markers = CARD_MARKERS[artifactType] ?? {};
  const meta = (changes as { metadata?: unknown } | undefined)?.metadata;
  if (!meta || typeof meta !== 'object') return changes;
  const cardOnly = ([k, v]: [string, unknown]) => drop.includes(k) || (k in markers && markers[k] === v);
  const entries = Object.entries(meta as Record<string, unknown>);
  if (!entries.some(cardOnly)) return changes;
  const kept = Object.fromEntries(entries.filter(e => !cardOnly(e)));
  return { ...changes, metadata: kept } as ArtifactChanges;
}
