// ─── Quick cards ─────────────────────────────────────────────────────────────
// Make a story card from a short text, without planning first: a quick task,
// a TODO or selection from the editor, or a story the repo-to-board pass
// proposed. Cards land under a named holding epic (created once), the same way
// GitHub Issues sync files imported issues.

import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges, StoryReference } from '../types';

export const QUICK_EPIC_TITLE = 'Quick tasks';
const QUICK_EPIC_GOAL = 'Small tasks started without planning';
const MAX_TITLE = 120;
export const DEFAULT_CRITERION = "The change the title describes is made, and the project's existing checks still pass.";

export type CardStore = Pick<ArtifactStore, 'getState' | 'createEpic' | 'createStory' | 'updateArtifact' | 'deleteArtifact'>;

/** Epic statuses under which a story may not be Ready for Dev (relational guards). */
const EPIC_NOT_READY = new Set(['draft', 'backlog']);

export interface CardDraft {
  readonly title: string;
  readonly notes?: string;
  /** "I want …" part of the user story; the title is used when absent. */
  readonly iWant?: string;
  readonly acceptanceCriteria?: readonly string[];
  readonly references?: readonly StoryReference[];
  readonly status?: 'ready-for-dev' | 'backlog';
  /** Extra story metadata (e.g. the GitHub issue it came from). */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

interface EpicLike { id: string; title?: string; status?: string }

/** A one-line card title: first non-empty line, trimmed and capped. */
export function cardTitle(text: string): string {
  const line = text.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? '';
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}

const epicsOf = (store: Pick<CardStore, 'getState'>): EpicLike[] => (store.getState() as { epics?: EpicLike[] }).epics ?? [];

/**
 * The id of the epic with this title, creating it the first time. A new epic
 * is "ready", so its stories may be Ready for Dev (a draft epic blocks that).
 */
export async function ensureEpic(store: CardStore, title: string, goal: string): Promise<string> {
  const existing = epicsOf(store).find(e => e.title === title);
  return existing ? existing.id : createReadyEpic(store, title, goal);
}

/** A new epic, "ready" so its stories may be Ready for Dev; never reuses one. */
export async function createReadyEpic(store: CardStore, title: string, goal: string): Promise<string> {
  const epic = store.createEpic();
  await store.updateArtifact('epic', epic.id, { title, goal, status: 'ready' } as ArtifactChanges);
  return epic.id;
}

/** Create one story under an epic; returns its id. */
export async function createCard(store: CardStore, draft: CardDraft, epicId: string): Promise<string> {
  const title = cardTitle(draft.title);
  if (!title) throw new Error('A card needs a title.');
  // Under one of your epics that is still a draft, the card waits in Backlog.
  const epicStatus = String(epicsOf(store).find(e => e.id === epicId)?.status ?? 'draft');
  const status = draft.status === 'backlog' || EPIC_NOT_READY.has(epicStatus) ? 'backlog' : 'ready-for-dev';
  const story = store.createStory(epicId);
  const changes: Record<string, unknown> = {
    title,
    status,
    userStory: { asA: 'developer', iWant: draft.iWant?.trim() || title, soThat: '' },
  };
  if (draft.notes?.trim()) changes.notes = draft.notes.trim();
  // Always at least one criterion: without one, the required-fields policy asks
  // the board's agent to write some, a blocking AI run on every quick card.
  const criteria = draft.acceptanceCriteria?.length ? draft.acceptanceCriteria : [DEFAULT_CRITERION];
  changes.acceptanceCriteria = criteria.map((criterion, i) => ({ id: `AC-${i + 1}`, criterion }));
  if (draft.references?.length) changes.references = [...draft.references];
  if (draft.metadata) changes.metadata = { ...draft.metadata };
  try {
    await store.updateArtifact('story', story.id, changes as ArtifactChanges);
  } catch (err) {
    // Don't leave an empty "New Story" behind.
    await store.deleteArtifact('story', story.id).catch(() => undefined);
    throw err;
  }
  return story.id;
}

/** Create a card under the "Quick tasks" epic; returns its id. */
export async function createQuickCard(store: CardStore, draft: CardDraft): Promise<string> {
  const epicId = await ensureEpic(store, QUICK_EPIC_TITLE, QUICK_EPIC_GOAL);
  return createCard(store, draft, epicId);
}
