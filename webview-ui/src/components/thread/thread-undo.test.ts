import { describe, it, expect } from 'vitest';
import { editLabel, inverseOf, stillAsEdited } from './thread-undo';
import type { Artifact } from '../../types';

const card = {
  id: 'S-1', type: 'story', title: 'Old', description: '', status: 'draft', position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
  dependencies: [], metadata: { requirementRefs: ['FR-1'], storyPoints: 3 },
} as unknown as Artifact;

describe('inverseOf', () => {
  it('restores the top-level fields and only the metadata fields an edit changed', () => {
    expect(inverseOf(card, { status: 'done', title: 'New' })).toEqual({ status: 'draft', title: 'Old' });
    expect(inverseOf(card, { metadata: { requirementRefs: ['FR-1', 'FR-2'], tasks: [] } as Artifact['metadata'] }))
      .toEqual({ metadata: { requirementRefs: ['FR-1'], tasks: [] } });
  });
});

describe('editLabel', () => {
  it('names what changed in plain words', () => {
    expect(editLabel(card, { status: 'done' })).toBe('status of S-1');
    expect(editLabel(card, { metadata: { requirementRefs: [] } as Artifact['metadata'] })).toBe('requirement links of S-1');
  });
});

describe('stillAsEdited', () => {
  it('matches the edit even when the store returns keys in another order', () => {
    const after = { metadata: { dependencies: { blockedBy: [{ storyId: 'S-2', title: 'T' }] } } as Artifact['metadata'] };
    const back = { ...card, metadata: { dependencies: { blockedBy: [{ title: 'T', storyId: 'S-2' }] } } } as unknown as Artifact;
    expect(stillAsEdited(back, after)).toBe(true);
  });

  it('notices a change made since', () => {
    expect(stillAsEdited({ ...card, status: 'review' } as Artifact, { status: 'done' })).toBe(false);
    expect(stillAsEdited({ ...card, status: 'done' } as Artifact, { status: 'done' })).toBe(true);
  });
});
