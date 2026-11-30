// ─── Unit tests: moving a story to another epic (mind map re-parent) ────────

import { describe, it, expect } from 'vitest';
import type { Epic, Story } from '../types';
import { moveStoryToEpic } from './l1-reductions';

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

  it('refuses to move the last story out of an epic', () => {
    const all = epics();
    expect(() => moveStoryToEpic(all, all[1], 0, story('S-2.1'), 'E-1')).toThrow(/last story in E-2/);
    expect(all[1].stories!.map(s => s.id)).toEqual(['S-2.1']);
  });

  it('refuses an epic that does not exist', () => {
    const all = epics();
    expect(() => moveStoryToEpic(all, all[0], 0, story('S-1.1'), 'E-9')).toThrow(/E-9 does not exist/);
    expect(all[0].stories).toHaveLength(2);
  });
});
