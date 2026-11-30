// ─── Definition of Done confirmations ───────────────────────────────────────
// The project's definition-of-done.json lists items (some required). A story
// confirms items by id in `dodConfirmed`; the card page's checklist and agents
// write it. Input from the webview is untrusted: keep only ids the project
// actually defines.

import type { ArtifactStore } from '../state/artifact-store';
import type { BmadArtifacts } from '../types';

/** Every Definition of Done item id the project defines. */
export function dodItemIds(state: Readonly<BmadArtifacts>): Set<string> {
  const items = (state.definitionOfDone as { items?: unknown } | undefined)?.items;
  const ids = new Set<string>();
  for (const it of Array.isArray(items) ? items as Record<string, unknown>[] : []) {
    if (it && typeof it.id === 'string' && it.id) ids.add(it.id);
  }
  return ids;
}

export interface BoardDodItem {
  id: string;
  item: string;
  required: boolean;
}

const MAX_ITEM_CHARS = 300;

/** The project's Definition of Done as the card page's checklist shows it. */
export function dodItemsForBoard(state: Readonly<BmadArtifacts>): BoardDodItem[] {
  const items = (state.definitionOfDone as { items?: unknown } | undefined)?.items;
  return (Array.isArray(items) ? items as Record<string, unknown>[] : []).flatMap(it => {
    if (!it || typeof it.id !== 'string' || !it.id) return [];
    const text = typeof it.item === 'string' && it.item.trim() ? it.item.trim() : it.id;
    return [{ id: it.id, item: text.slice(0, MAX_ITEM_CHARS), required: it.required === true }];
  });
}

/** The confirmed ids to save: known items only, each once, in the project's order. */
export function sanitizeDodConfirmed(state: Readonly<BmadArtifacts>, ids: unknown): string[] {
  const wanted = new Set(Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string') : []);
  return [...dodItemIds(state)].filter(id => wanted.has(id));
}

/** Save a story's confirmations (from the card page). Returns false when the story is unknown. */
export async function setDodConfirmed(store: ArtifactStore, storyId: unknown, ids: unknown): Promise<boolean> {
  if (typeof storyId !== 'string' || !storyId) return false;
  const found = store.findArtifactById(storyId);
  if (!found || found.type !== 'story') return false;
  await store.updateArtifact('story', storyId, { dodConfirmed: sanitizeDodConfirmed(store.getState(), ids) });
  return true;
}
