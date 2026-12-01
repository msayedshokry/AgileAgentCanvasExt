import { describe, it, expect } from 'vitest';
import { withoutCardOnlyFields } from './card-only-fields';

describe('withoutCardOnlyFields', () => {
  it('drops what only the canvas card has, per type', () => {
    expect(withoutCardOnlyFields('story', { metadata: { epicTitle: 'E', testCases: [], storyPoints: 3 } } as never))
      .toEqual({ metadata: { storyPoints: 3 } });
    expect(withoutCardOnlyFields('requirement', { metadata: { requirementStatus: 'approved', priority: 'high' } } as never))
      .toEqual({ metadata: { priority: 'high' } });
    expect(withoutCardOnlyFields('risk', { metadata: { riskStatus: 'open', source: 'bmm-risks', owner: 'A' } } as never))
      .toEqual({ metadata: { owner: 'A' } });
  });

  it('keeps a real field that happens to share a marker name, and leaves other changes alone', () => {
    expect(withoutCardOnlyFields('risk', { metadata: { source: 'customer interview' } } as never))
      .toEqual({ metadata: { source: 'customer interview' } });
    const plain = { status: 'done' } as never;
    expect(withoutCardOnlyFields('story', plain)).toBe(plain);
    expect(withoutCardOnlyFields('vision', { metadata: { anything: 1 } } as never)).toEqual({ metadata: { anything: 1 } });
  });
});
