// ─── Unit tests: moving a story to another epic (mind map re-parent) ────────

import { describe, it, expect } from 'vitest';
import type { Epic, Story } from '../types';
import { moveStoryToEpic } from './l1-reductions';
import { isStoryMovedBetweenEpics } from './artifact-file-writer';

const story = (id: string) => ({ id, title: id, status: 'draft' } as unknown as Story);
const epics = (): Epic[] => [
  { id: 'E-1', title: 'One', stories: [story('S-1.1'), story('S-1.2')] },
  { id: 'E-2', title: 'Two', stories: [story('S-2.1')] },
] as unknown as Epic[];

describe('moveStoryToEpic', () => {
  it('moves the story to the end of the target epic and out of the source', () => {
    const all = epics();
    moveStoryToEpic(all, all[0], 0, { ...story('S-1.1'), title: 'Renamed' } as Story, 'E-2');
    expect(all[0].stories!.map(s => s.id)).toEqual(['S-1.2']);
    expect(all[1].stories!.map(s => s.id)).toEqual(['S-2.1', 'S-1.1']);
    expect(all[1].stories![1].title).toBe('Renamed');
  });

  it('can move the last story out of an epic, leaving it empty', () => {
    const all = epics();
    moveStoryToEpic(all, all[1], 0, story('S-2.1'), 'E-1');
    expect(all[1].stories).toEqual([]);
    expect(all[0].stories!.map(s => s.id)).toEqual(['S-1.1', 'S-1.2', 'S-2.1']);
  });

  it('refuses an epic that does not exist', () => {
    const all = epics();
    expect(() => moveStoryToEpic(all, all[0], 0, story('S-1.1'), 'E-9')).toThrow(/E-9 does not exist/);
    expect(all[0].stories).toHaveLength(2);
  });
});

describe('isStoryMovedBetweenEpics', () => {
  it('is true only for the same story file in another epic folder', () => {
    expect(isStoryMovedBetweenEpics('/p/ctx/epics/epic-1/stories/S-1.1.json', '/p/ctx/epics/epic-2/stories/S-1.1.json')).toBe(true);
    expect(isStoryMovedBetweenEpics('C:\\p\\epics\\epic-1\\stories\\S-1.json', 'C:\\p\\epics\\epic-2\\stories\\S-1.json')).toBe(true);
  });

  it('leaves every other path change alone', () => {
    // same epic (rewrite in place)
    expect(isStoryMovedBetweenEpics('/p/epics/epic-1/stories/S-1.json', '/p/epics/epic-1/stories/S-1.json')).toBe(false);
    // legacy standalone story outside an epic folder
    expect(isStoryMovedBetweenEpics('/p/implementation/S-1.json', '/p/epics/epic-1/stories/S-1.json')).toBe(false);
    // different file name
    expect(isStoryMovedBetweenEpics('/p/epics/epic-1/stories/S-1.json', '/p/epics/epic-2/stories/S-2.json')).toBe(false);
    // different project roots
    expect(isStoryMovedBetweenEpics('/a/epics/epic-1/stories/S-1.json', '/b/epics/epic-2/stories/S-1.json')).toBe(false);
    expect(isStoryMovedBetweenEpics('S-1.json', '/p/epics/epic-2/stories/S-1.json')).toBe(false);
  });
});
