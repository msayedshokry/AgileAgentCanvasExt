// "Fill with AI": the board's agent writes a story's missing fields, only when the user clicks.
import { describe, it, expect, vi } from 'vitest';

vi.mock('./harness/board-ask', () => ({ askBoardModel: vi.fn() }));

import { fillStoryFieldsWithAI, parseStoryFields, storyFieldsPrompt, type Ask, type StoryFieldsStore } from './story-fields-ai';
import { missingStoryFields, PLACEHOLDER_USER_STORY, placeholderCriteria } from '../types/story-fields';

function fakeStore(story: Record<string, unknown>): StoryFieldsStore & { story: Record<string, unknown>; updates: unknown[] } {
  const state = { story, updates: [] as unknown[] };
  return {
    ...state,
    get story() { return state.story; },
    findArtifactById: (id: string) => (id === state.story.id ? { type: 'story', artifact: state.story } : null),
    updateArtifact: async (_type: string, _id: string, changes: unknown) => {
      state.updates.push(changes);
      state.story = { ...state.story, ...(changes as object) };
    },
  };
}

const answer = (json: unknown): Ask => vi.fn(async () => ({ ok: true as const, via: 'Claude Code', text: JSON.stringify(json) }));

describe('which story fields are missing', () => {
  it('counts empty and placeholder fields as missing', () => {
    expect(missingStoryFields({})).toEqual(['userStory', 'acceptanceCriteria']);
    expect(missingStoryFields({ userStory: { ...PLACEHOLDER_USER_STORY }, acceptanceCriteria: placeholderCriteria('Due dates') })).toEqual(['userStory', 'acceptanceCriteria']);
    expect(missingStoryFields({ acceptanceCriteria: [{ given: 'the feature is implemented', when: 'the user uses it', then: 'it works as expected' }] })).toContain('acceptanceCriteria');
  });

  it('counts written fields as present', () => {
    expect(missingStoryFields({ userStory: { iWant: 'a due date' }, acceptanceCriteria: [{ criterion: 'A task saves its due date' }] })).toEqual([]);
    // One real criterion next to a placeholder is the user's work: keep it.
    expect(missingStoryFields({ userStory: { iWant: 'x' }, acceptanceCriteria: [...placeholderCriteria('T'), { criterion: 'Real' }] })).toEqual([]);
  });
});

describe('Fill with AI', () => {
  it('asks under the story-fields workflow for only the missing fields, and saves them', async () => {
    const store = fakeStore({ id: 'S-1', title: 'Due dates', userStory: { asA: 'planner', iWant: 'due dates', soThat: 'I plan' }, acceptanceCriteria: placeholderCriteria('Due dates') });
    const ask = answer({ acceptanceCriteria: [{ given: 'a task', when: 'I set a due date', then: 'it is saved' }, 'Overdue tasks are red'] });

    const result = await fillStoryFieldsWithAI(store, 'S-1', ask);

    expect(result).toEqual({ ok: true, filled: ['acceptanceCriteria'], via: 'Claude Code' });
    const [prompt, opts] = vi.mocked(ask).mock.calls[0];
    expect(opts).toEqual({ workflowId: 'story-fields' });
    expect(prompt).toContain('"acceptanceCriteria"');
    expect(prompt).not.toContain('"userStory": {');
    expect(store.updates).toEqual([{ acceptanceCriteria: [{ given: 'a task', when: 'I set a due date', then: 'it is saved' }, { criterion: 'Overdue tasks are red' }] }]);
  });

  it('leaves a field the user filled while the agent was answering', async () => {
    const store = fakeStore({ id: 'S-1', title: 'T' });
    const ask: Ask = vi.fn(async () => {
      // The user types the user story while the agent is still answering.
      await store.updateArtifact('story', 'S-1', { userStory: { asA: 'admin', iWant: 'mine', soThat: 'mine' } } as never);
      return { ok: true as const, via: 'Codex', text: JSON.stringify({ userStory: { asA: 'a', iWant: 'theirs', soThat: 'b' }, acceptanceCriteria: ['C1'] }) };
    });
    const result = await fillStoryFieldsWithAI(store, 'S-1', ask);
    expect(result).toMatchObject({ ok: true, filled: ['acceptanceCriteria'] });
    expect(store.story.userStory).toEqual({ asA: 'admin', iWant: 'mine', soThat: 'mine' });
  });

  it('reports why when no agent can answer, and saves nothing', async () => {
    const store = fakeStore({ id: 'S-1', title: 'T' });
    const ask: Ask = vi.fn(async () => ({ ok: false as const, error: 'No agent or AI model is available.' }));
    expect(await fillStoryFieldsWithAI(store, 'S-1', ask)).toEqual({ ok: false, error: 'No agent or AI model is available.' });
    expect(store.updates).toEqual([]);
  });

  it('asks nothing for a story that is complete, or for something that is not a story', async () => {
    const ask = answer({});
    const done = fakeStore({ id: 'S-1', title: 'T', userStory: { iWant: 'x' }, acceptanceCriteria: [{ criterion: 'c' }] });
    expect(await fillStoryFieldsWithAI(done, 'S-1', ask)).toMatchObject({ ok: false });
    expect(await fillStoryFieldsWithAI(done, 'EPIC-1', ask)).toEqual({ ok: false, error: 'No story EPIC-1.' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('ignores an answer with nothing usable', async () => {
    const store = fakeStore({ id: 'S-1', title: 'T' });
    const ask: Ask = vi.fn(async () => ({ ok: true as const, via: 'Pi', text: 'Sorry, I cannot help with that.' }));
    expect(await fillStoryFieldsWithAI(store, 'S-1', ask)).toEqual({ ok: false, error: 'Pi gave no usable user story or acceptance criteria.' });
    expect(store.updates).toEqual([]);
  });
});

describe('reading the answer', () => {
  it('takes JSON wrapped in prose and drops empty entries', () => {
    const text = 'Here you go:\n{"userStory":{"iWant":"to export"},"acceptanceCriteria":["", {"description":"CSV downloads"}]}';
    expect(parseStoryFields(text, ['userStory', 'acceptanceCriteria'])).toEqual({
      userStory: { asA: 'user', iWant: 'to export', soThat: '' },
      acceptanceCriteria: [{ criterion: 'CSV downloads' }],
    });
  });

  it('mentions the existing user story when only criteria are asked for', () => {
    const prompt = storyFieldsPrompt({ id: 'S-2', title: 'Export', userStory: { asA: 'admin', iWant: 'to export', soThat: 'I audit' } }, ['acceptanceCriteria']);
    expect(prompt).toContain('As a admin, I want to export, so that I audit');
  });
});
