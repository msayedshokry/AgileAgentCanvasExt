// New goal → proposed stories, from the board's agent's answer.
import { describe, it, expect } from 'vitest';
import { goalSplitPrompt, MAX_GOAL_STORIES, parseProposedStories } from './goal-split';

describe('splitting a goal into stories', () => {
  it('asks for one JSON object with a stories list', () => {
    const prompt = goalSplitPrompt('Add due dates');
    expect(prompt).toContain('{"stories": [');
    expect(prompt).toContain('Goal: Add due dates');
  });

  it('reads the stories object, fenced or bare, and a bare array', () => {
    const one = { title: 'Due date field', description: 'Tasks get an optional due date', priority: 'high' };
    expect(parseProposedStories(JSON.stringify({ stories: [one] }), 7)).toEqual([{ id: 'proposed-7-1', ...one }]);
    expect(parseProposedStories('```json\n' + JSON.stringify({ stories: [one] }) + '\n```', 7)).toHaveLength(1);
    expect(parseProposedStories('Here you go: ' + JSON.stringify([one]), 7)).toEqual([{ id: 'proposed-7-1', ...one }]);
  });

  it(`keeps at most ${MAX_GOAL_STORIES} stories and drops entries without a title`, () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ title: `S${i}` }));
    expect(parseProposedStories(JSON.stringify({ stories: [{ description: 'no title' }, ...many] }))).toHaveLength(MAX_GOAL_STORIES);
  });

  it('is empty for an answer without stories', () => {
    expect(parseProposedStories("I'm sorry, I can't do that.")).toEqual([]);
    expect(parseProposedStories(JSON.stringify({ result: 'none' }))).toEqual([]);
  });
});
