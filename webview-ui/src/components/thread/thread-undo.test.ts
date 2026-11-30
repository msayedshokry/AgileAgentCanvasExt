import { describe, it, expect } from 'vitest';
import { editLabel, inverseOf } from './thread-undo';
import type { Artifact } from '../../types';

const card = {
  id: 'S-1', type: 'story', title: 'Old', description: '', status: 'draft', position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
  dependencies: [], metadata: { requirementRefs: ['FR-1'], storyPoints: 3 },
} as unknown as Artifact;

describe('inverseOf', () => {
  it('restores the top-level fields and only the metadata fields an edit changed', () => {
    expect(inverseOf(card, { status: 'done', title: 'New' })).toEqual({ status: 'draft', title: 'Old' });
    expect(inverseOf(card, { metadata: { requirementRefs: ['FR-1', 'FR-2'], tasks: [] } as Artifact['metadata'] }))
      .toEqual({ metadata: { requirementRefs: ['FR-1'], tasks: undefined } });
  });
});

describe('editLabel', () => {
  it('names what changed in plain words', () => {
    expect(editLabel(card, { status: 'done' })).toBe('status of S-1');
    expect(editLabel(card, { metadata: { requirementRefs: [] } as Artifact['metadata'] })).toBe('requirement links of S-1');
  });
});
