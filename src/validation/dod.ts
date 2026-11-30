// ─── Definition of Done confirmations ───────────────────────────────────────
// The project's definition-of-done.json lists items (some required). A story
// confirms items by id in `dodConfirmed`; the card page's checklist and agents
// write it. Input from the webview is untrusted: keep only ids the project
// actually defines.

import type { ArtifactStore } from '../state/artifact-store';
import type { BmadArtifacts } from '../types';
import { personOnlyDodItems } from './project-index';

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
  /** Only a person may confirm it; agents' ticks are ignored. */
  personOnly?: boolean;
}

/** Who confirmed what, tolerant of junk. */
export function readConfirmedBy(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

const MAX_ITEM_CHARS = 300;

/** The project's Definition of Done as the card page's checklist shows it. */
export function dodItemsForBoard(state: Readonly<BmadArtifacts>): BoardDodItem[] {
  const items = (state.definitionOfDone as { items?: unknown } | undefined)?.items;
  return (Array.isArray(items) ? items as Record<string, unknown>[] : []).flatMap(it => {
    if (!it || typeof it.id !== 'string' || !it.id) return [];
    const text = typeof it.item === 'string' && it.item.trim() ? it.item.trim() : it.id;
    return [{ id: it.id, item: text.slice(0, MAX_ITEM_CHARS), required: it.required === true, personOnly: it.confirmBy === 'person' }];
  });
}

/**
 * The story's confirmations after ticking (or clearing) one item. Only an item
 * the project defines can change; everything else already confirmed stays —
 * including ids an agent wrote for items since renamed — so one checkbox can
 * never wipe other confirmations, even from a stale card page.
 */
export function toggleDodConfirmed(state: Readonly<BmadArtifacts>, current: unknown, id: unknown, checked: unknown): string[] | null {
  if (typeof id !== 'string' || !dodItemIds(state).has(id) || typeof checked !== 'boolean') return null;
  const had = Array.isArray(current) ? current.filter((i): i is string => typeof i === 'string') : [];
  const without = had.filter(i => i !== id);
  return checked ? [...without, id] : without;
}

/**
 * The story's confirmations after an agent reports items it met: known ids
 * are added (never removed — an agent can't un-confirm what the user ticked),
 * unknown ones are returned so the board can say they were ignored.
 */
export interface DodConfirmation {
  next: string[];
  nextBy: Record<string, string>;
  added: string[];
  unknown: string[];
  /** Items only a person may confirm: not added. */
  personOnly: string[];
}

export function confirmDod(
  state: Readonly<BmadArtifacts>, current: unknown, ids: readonly string[], by: string, currentBy?: unknown,
): DodConfirmation {
  const known = dodItemIds(state);
  const people = personOnlyDodItems(state);
  const had = Array.isArray(current) ? current.filter((i): i is string => typeof i === 'string') : [];
  const personOnly = ids.filter(id => known.has(id) && people.has(id));
  const added = ids.filter(id => known.has(id) && !people.has(id) && !had.includes(id));
  const nextBy = { ...readConfirmedBy(currentBy), ...Object.fromEntries(added.map(id => [id, by])) };
  return { next: [...had, ...added], nextBy, added, unknown: ids.filter(id => !known.has(id)), personOnly };
}

/** Save one checkbox of a story's checklist (card page). Returns false when nothing was saved. */
export async function setDodConfirmed(store: ArtifactStore, storyId: unknown, id: unknown, checked: unknown): Promise<boolean> {
  if (typeof storyId !== 'string' || !storyId) return false;
  const found = store.findArtifactById(storyId);
  if (!found || found.type !== 'story') return false;
  const story = found.artifact as { dodConfirmed?: unknown; dodConfirmedBy?: unknown };
  const next = toggleDodConfirmed(store.getState(), story.dodConfirmed, id, checked);
  if (!next) return false;
  const { [id as string]: _was, ...others } = readConfirmedBy(story.dodConfirmedBy);
  const dodConfirmedBy = checked ? { ...others, [id as string]: 'you' } : others;
  await store.updateArtifact('story', storyId, { dodConfirmed: next, dodConfirmedBy });
  return true;
}
