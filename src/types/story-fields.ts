// ─── A story's user story and acceptance criteria: missing or placeholder ───
// Saves fill a story's missing fields with placeholder text (never AI). The
// card's "Fill with AI" button offers to replace what is still missing or a
// placeholder. Shared by the extension and the webview: no imports.

/** What a save writes for a story with no "I want". */
export const PLACEHOLDER_USER_STORY = { asA: 'user', iWant: 'to use this feature', soThat: 'I can complete my work' } as const;

/** The criteria a save writes for a story with none. */
export function placeholderCriteria(title: string): Array<{ criterion: string }> {
  return [
    { criterion: `${title}: basic functionality works as expected` },
    { criterion: `${title}: edge cases are handled gracefully` },
  ];
}

/** The criterion the loader gives a story file that has none. */
const LOADER_PLACEHOLDER = { given: 'the feature is implemented', when: 'the user uses it', then: 'it works as expected' };

export type StoryField = 'userStory' | 'acceptanceCriteria';

interface StoryLike {
  readonly userStory?: { readonly iWant?: unknown } | null;
  readonly acceptanceCriteria?: readonly unknown[] | null;
}

function isPlaceholderCriterion(ac: unknown): boolean {
  if (!ac || typeof ac !== 'object') return false;
  const c = ac as Record<string, unknown>;
  if (typeof c.criterion === 'string') {
    return c.criterion.endsWith(': basic functionality works as expected') || c.criterion.endsWith(': edge cases are handled gracefully');
  }
  return c.given === LOADER_PLACEHOLDER.given && c.when === LOADER_PLACEHOLDER.when && c.then === LOADER_PLACEHOLDER.then;
}

/** The story's fields that are empty or still hold placeholder text. */
export function missingStoryFields(story: StoryLike | null | undefined): StoryField[] {
  if (!story) return [];
  const out: StoryField[] = [];
  const iWant = story.userStory?.iWant;
  if (typeof iWant !== 'string' || !iWant.trim() || iWant === PLACEHOLDER_USER_STORY.iWant) out.push('userStory');
  const criteria = story.acceptanceCriteria ?? [];
  if (criteria.length === 0 || criteria.every(isPlaceholderCriterion)) out.push('acceptanceCriteria');
  return out;
}
