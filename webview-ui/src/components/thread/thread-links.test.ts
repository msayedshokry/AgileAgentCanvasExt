import { describe, it, expect } from 'vitest';
import { linkEditors } from './thread-links';
import type { Artifact } from '../../types';

const art = (id: string, type: Artifact['type'], metadata: Record<string, unknown> = {}): Artifact => ({
  id, type, title: id, description: '', status: 'draft', position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
  dependencies: [], metadata: metadata as Artifact['metadata'],
});

const all = [
  art('FR-1', 'requirement'), art('FR-2', 'requirement'),
  art('E-1', 'epic', { dependencies: ['E-2'], functionalRequirements: ['FR-1'], totalStoryCount: 3 }), art('E-2', 'epic'),
  art('S-1', 'story', { requirementRefs: ['FR-1'], dependencies: { blockedBy: [{ storyId: 'S-2' }], blocks: ['S-3'] }, epicTitle: 'computed' }),
  art('S-2', 'story'),
];
const card = (id: string) => all.find(a => a.id === id)!;

describe('linkEditors', () => {
  it('edits a story’s dependencies and requirement links, sending only that field', () => {
    const e = linkEditors(card('S-1'), all);
    expect(e.dependsOn!.ids).toEqual(['S-2']);
    expect(e.dependsOn!.save([])).toEqual([{ id: 'S-1', updates: { metadata: { dependencies: { blockedBy: [], blocks: ['S-3'] } } } }]);
    // The story schema wants objects: kept entries stay as they are, new ones get the story's title.
    expect(e.dependsOn!.save(['S-2', 'S-9'])[0].updates).toEqual({ metadata: { dependencies: {
      blockedBy: [{ storyId: 'S-2' }, { storyId: 'S-9' }], blocks: ['S-3'],
    } } });
    expect(linkEditors(card('S-2'), all).dependsOn!.save(['S-1'])[0].updates).toEqual({ metadata: { dependencies: { blockedBy: [{ storyId: 'S-1', title: 'S-1' }] } } });
    expect(e.tracesTo!.save(['FR-1', 'FR-2'])).toEqual([{ id: 'S-1', updates: { metadata: { requirementRefs: ['FR-1', 'FR-2'] } } }]);
    expect(e.dependsOn!.candidates.map(c => c.id)).toEqual(['S-2']);
  });

  it('edits an epic’s dependencies and the requirements it delivers', () => {
    const e = linkEditors(card('E-1'), all);
    expect(e.dependsOn!.ids).toEqual(['E-2']);
    expect(e.dependsOn!.save([])).toEqual([{ id: 'E-1', updates: { metadata: { dependencies: [] } } }]);
    expect(e.tracesTo!.save(['FR-1', 'FR-2'])).toEqual([{ id: 'E-1', updates: { metadata: { functionalRequirements: ['FR-1', 'FR-2'] } } }]);
  });

  it('links stories to a requirement from the requirement side', () => {
    const e = linkEditors(card('FR-1'), all);
    expect(e.tracedBy!.ids).toEqual(['S-1']);
    expect(e.tracedBy!.save(['S-2'])).toEqual([
      { id: 'S-2', updates: { metadata: { requirementRefs: ['FR-1'] } } },
      { id: 'S-1', updates: { metadata: { requirementRefs: [] } } },
    ]);
  });

  it('links stories to an NFR the same way', () => {
    const nfr = art('NFR-1', 'nfr');
    expect(linkEditors(nfr, [...all, nfr]).tracedBy!.save(['S-2'])).toEqual([{ id: 'S-2', updates: { metadata: { requirementRefs: ['NFR-1'] } } }]);
    expect(linkEditors(card('S-1'), [...all, nfr]).tracesTo!.candidates.map(c => c.id)).toEqual(['FR-1', 'FR-2', 'NFR-1']);
  });

  it('offers nothing for other card types', () => {
    expect(linkEditors(art('V', 'vision'), all)).toEqual({});
  });
});
