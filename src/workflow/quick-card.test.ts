import { describe, expect, it } from 'vitest';
import { cardTitle, createCard, createQuickCard, ensureEpic, QUICK_EPIC_TITLE, type CardStore } from './quick-card';

interface FakeEpic { id: string; title?: string; goal?: string; status?: string; stories: Array<Record<string, unknown>> }

function fakeStore(epics: FakeEpic[] = []): CardStore & { epics: FakeEpic[] } {
  const store = {
    epics,
    getState: () => ({ epics }),
    createEpic: () => {
      const epic: FakeEpic = { id: `EPIC-${epics.length + 1}`, stories: [] };
      epics.push(epic);
      return epic;
    },
    createStory: (epicId?: string) => {
      const epic = epics.find(e => e.id === epicId);
      if (!epic) throw new Error(`Epic ${epicId} not found`);
      const story = { id: `STORY-${epic.id.slice(5)}-${epic.stories.length + 1}`, title: 'New Story', status: 'draft' };
      epic.stories.push(story);
      return story;
    },
    updateArtifact: async (type: string, id: string, changes: Record<string, unknown>) => {
      if (type === 'epic') Object.assign(epics.find(e => e.id === id)!, changes);
      else if (changes.title === 'refused') throw new Error('Blocked by policies');
      else Object.assign(epics.flatMap(e => e.stories).find(s => s.id === id)!, changes);
    },
    deleteArtifact: async (_type: string, id: string) => {
      for (const e of epics) e.stories = e.stories.filter(s => s.id !== id);
    },
  };
  return store as unknown as CardStore & { epics: FakeEpic[] };
}

describe('cardTitle', () => {
  it('takes the first non-empty line, trimmed', () => {
    expect(cardTitle('\n   fix the login bug  \nmore detail')).toBe('fix the login bug');
  });

  it('caps long titles with an ellipsis', () => {
    const title = cardTitle('x'.repeat(300));
    expect(title.length).toBe(120);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('ensureEpic', () => {
  it('creates the epic once and reuses it', async () => {
    const store = fakeStore();
    const first = await ensureEpic(store, 'Quick tasks', 'goal');
    const second = await ensureEpic(store, 'Quick tasks', 'goal');
    expect(first).toBe(second);
    expect(store.epics).toHaveLength(1);
    expect(store.epics[0]).toMatchObject({ title: 'Quick tasks', status: 'ready' });
  });
});

describe('createQuickCard', () => {
  it('files the card under Quick tasks as ready for dev', async () => {
    const store = fakeStore([{ id: 'EPIC-1', title: 'Existing', stories: [] }]);
    const id = await createQuickCard(store, { title: 'Add a dark mode toggle' });
    const epic = store.epics.find(e => e.title === QUICK_EPIC_TITLE)!;
    expect(epic.stories.map(s => s.id)).toEqual([id]);
    expect(epic.stories[0]).toMatchObject({
      title: 'Add a dark mode toggle',
      status: 'ready-for-dev',
      userStory: { asA: 'developer', iWant: 'Add a dark mode toggle', soThat: '' },
    });
    // No criteria of its own: the save fills placeholders, which Fill with AI can replace.
    expect(epic.stories[0].acceptanceCriteria).toBeUndefined();
  });

  it('stores notes, acceptance criteria and file references', async () => {
    const store = fakeStore();
    await createQuickCard(store, {
      title: 'TODO: handle empty list',
      notes: ' from the editor ',
      acceptanceCriteria: ['shows a message when empty'],
      references: [{ source: 'src/a.ts', section: 'L3-L4', quote: 'x' }],
    });
    const story = store.epics[0].stories[0];
    expect(story.notes).toBe('from the editor');
    expect(story.acceptanceCriteria).toEqual([{ id: 'AC-1', criterion: 'shows a message when empty' }]);
    expect(story.references).toEqual([{ source: 'src/a.ts', section: 'L3-L4', quote: 'x' }]);
  });

  it('puts the card in Backlog under an epic that is still a draft', async () => {
    const store = fakeStore([{ id: 'EPIC-1', title: 'Yours', status: 'draft', stories: [] }]);
    await createCard(store, { title: 'Wire up the API' }, 'EPIC-1');
    expect(store.epics[0].stories[0].status).toBe('backlog');
  });

  it('removes the empty story when the update is refused', async () => {
    const store = fakeStore([{ id: 'EPIC-1', status: 'ready', stories: [] }]);
    await expect(createCard(store, { title: 'refused' }, 'EPIC-1')).rejects.toThrow('Blocked by policies');
    expect(store.epics[0].stories).toHaveLength(0);
  });

  it('rejects an empty title without creating a story', async () => {
    const store = fakeStore([{ id: 'EPIC-1', stories: [] }]);
    await expect(createCard(store, { title: '  \n ' }, 'EPIC-1')).rejects.toThrow('needs a title');
    expect(store.epics[0].stories).toHaveLength(0);
  });
});
