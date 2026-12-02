// ─── "Fill with AI": a story's missing fields, written by the board's agent ──
// Runs only when the user clicks the button on a story card. Saves never call
// AI: they leave placeholders (src/harness/policy-engine.ts, required-fields),
// and this replaces whatever is still missing or a placeholder.

import { askBoardModel, type BoardAnswer, type BoardAskOptions } from './harness/board-ask';
import { STORY_FIELDS_WORKFLOW } from './harness/one-off-workflows';
import { missingStoryFields, type StoryField } from '../types/story-fields';
import type { ArtifactChanges } from '../state/reducer-types';

interface StoryForPrompt {
  readonly id: string;
  readonly title?: string;
  readonly description?: string;
  readonly userStory?: { readonly asA?: string; readonly iWant?: string; readonly soThat?: string };
  readonly acceptanceCriteria?: readonly unknown[];
}

/** The store calls this action needs. */
export interface StoryFieldsStore {
  findArtifactById(id: string): { type: string; artifact: unknown } | null;
  updateArtifact(type: string, id: string, changes: ArtifactChanges): Promise<void>;
}

export type FillResult =
  | { readonly ok: true; readonly filled: readonly StoryField[]; readonly via: string }
  | { readonly ok: false; readonly error: string };

export type Ask = (prompt: string, opts: BoardAskOptions) => Promise<BoardAnswer>;

/** What the agent is asked for: only the missing fields, as JSON. */
export function storyFieldsPrompt(story: StoryForPrompt, missing: readonly StoryField[]): string {
  const shapes: Record<StoryField, string> = {
    userStory: '  "userStory": { "asA": "type of user", "iWant": "what they want", "soThat": "why they want it" }',
    acceptanceCriteria: '  "acceptanceCriteria": [{ "given": "context", "when": "action", "then": "outcome" }]',
  };
  return [
    'You are writing missing fields for a user story in a BMAD agile project.',
    '',
    `Story ID: ${story.id}`,
    `Title: "${story.title ?? ''}"`,
    story.description ? `Description: ${story.description}` : '',
    !missing.includes('userStory') && story.userStory?.iWant
      ? `User story: As a ${story.userStory.asA ?? 'user'}, I want ${story.userStory.iWant}, so that ${story.userStory.soThat ?? ''}`
      : '',
    '',
    'Write ONLY these fields, as one JSON object (2 to 5 acceptance criteria, each testable):',
    '{',
    missing.map((f) => shapes[f]).join(',\n'),
    '}',
    'Reply with the JSON object only: no explanation, no markdown, no code fences.',
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The fields the answer gives, in the store's shapes; only the ones asked for. */
export function parseStoryFields(answer: string, missing: readonly StoryField[]): Partial<Record<StoryField, unknown>> {
  const json = answer.match(/\{[\s\S]*\}/);
  if (!json) return {};
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(json[0]) as Record<string, unknown>;
  } catch {
    return {};
  }
  const out: Partial<Record<StoryField, unknown>> = {};
  const us = data.userStory as Record<string, unknown> | undefined;
  if (missing.includes('userStory') && us && text(us.iWant)) {
    out.userStory = { asA: text(us.asA) || 'user', iWant: text(us.iWant), soThat: text(us.soThat) };
  }
  if (missing.includes('acceptanceCriteria') && Array.isArray(data.acceptanceCriteria)) {
    const criteria = data.acceptanceCriteria.flatMap((ac): Array<Record<string, string>> => {
      if (typeof ac === 'string') return text(ac) ? [{ criterion: text(ac) }] : [];
      if (!ac || typeof ac !== 'object') return [];
      const c = ac as Record<string, unknown>;
      if (text(c.given) && text(c.when) && text(c.then)) return [{ given: text(c.given), when: text(c.when), then: text(c.then) }];
      const criterion = text(c.criterion) || text(c.description);
      return criterion ? [{ criterion }] : [];
    });
    if (criteria.length > 0) out.acceptanceCriteria = criteria;
  }
  return out;
}

/**
 * Ask the board's agent for the story's missing or placeholder fields and save
 * them. Fields the user filled in meanwhile are left alone.
 */
export async function fillStoryFieldsWithAI(store: StoryFieldsStore, storyId: string, ask: Ask = askBoardModel): Promise<FillResult> {
  const found = store.findArtifactById(storyId);
  if (!found || found.type !== 'story') return { ok: false, error: `No story ${storyId}.` };
  const story = found.artifact as StoryForPrompt;
  const missing = missingStoryFields(story);
  if (missing.length === 0) return { ok: false, error: `${storyId} already has its user story and acceptance criteria.` };

  const answer = await ask(storyFieldsPrompt(story, missing), { workflowId: STORY_FIELDS_WORKFLOW });
  if (!answer.ok) return { ok: false, error: answer.error };
  const fields = parseStoryFields(answer.text, missing);

  // The user may have typed while the agent answered: fill only what is still missing.
  const now = store.findArtifactById(storyId);
  const stillMissing = new Set(missingStoryFields(now?.artifact as StoryForPrompt | undefined));
  const changes = Object.fromEntries(Object.entries(fields).filter(([k]) => stillMissing.has(k as StoryField)));
  const filled = Object.keys(changes) as StoryField[];
  if (filled.length === 0) return { ok: false, error: `${answer.via} gave no usable user story or acceptance criteria.` };
  await store.updateArtifact('story', storyId, changes as ArtifactChanges);
  return { ok: true, filled, via: answer.via };
}
