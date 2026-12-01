import { describe, it, expect } from 'vitest';
import { dependentsOf, dependsOn, linkEditors } from './thread-links';
import type { Artifact } from '../../types';

const art = (id: string, type: Artifact['type'], metadata: Record<string, unknown> = {}, parentId?: string, arrows: string[] = []): Artifact => ({
  id, type, title: id, description: '', status: 'draft', position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
  dependencies: arrows, metadata: metadata as Artifact['metadata'], ...(parentId ? { parentId } : {}),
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

describe('dependency warnings and epic requirement fields', () => {
  const plan = [
    art('E-1', 'epic'), art('E-2', 'epic'),
    art('S-1', 'story', {}, 'E-1'),
    art('S-2', 'story', { dependencies: { blockedBy: [{ storyId: 'S-1' }] } }, 'E-1'),
    // A "related" story is drawn as an arrow but is not a dependency: no cycle.
    art('S-3', 'story', { dependencies: { relatedStories: ['S-1'] } }, 'E-2', ['S-1']),
    art('FR-1', 'requirement'), art('NFR-1', 'nfr'), art('ADD-1', 'additional-req'),
  ];
  const find = (id: string) => plan.find(a => a.id === id)!;

  it('blocks a dependency that would make a cycle and flags one on a later epic', () => {
    const note = linkEditors(find('S-1'), plan).dependsOn!.noteFor!;
    expect(note(find('S-2'))).toEqual({ text: 'would make a cycle', blocked: true });
    expect(note(find('S-3'))).toEqual({ text: 'in a later epic' });
    expect(dependsOn(plan, 'S-2', 'S-1')).toBe(true);
    expect(dependsOn(plan, 'S-1', 'S-2')).toBe(false);
  });

  it('puts each requirement an epic delivers in its own field', () => {
    const epic = { ...find('E-1'), metadata: { functionalRequirements: ['FR-1'] } as Artifact['metadata'] };
    const e = linkEditors(epic, plan).tracesTo!;
    expect(e.candidates.map(c => c.id)).toEqual(['FR-1', 'NFR-1', 'ADD-1']);
    expect(e.save(['FR-1', 'NFR-1', 'ADD-1'])).toEqual([{ id: 'E-1', updates: { metadata: {
      nonFunctionalRequirements: ['NFR-1'], additionalRequirements: ['ADD-1'],
    } } }]);
    expect(e.save([])).toEqual([{ id: 'E-1', updates: { metadata: { functionalRequirements: [] } } }]);
  });
});

describe('stories whose dependencies are a plain id list', () => {
  const plain = art('S-9', 'story', { dependencies: ['S-1', 'S-2'] });

  it('shows them, and saves an edit in the object form without numeric keys', () => {
    const e = linkEditors(plain, [...all, plain]).dependsOn!;
    expect(e.ids).toEqual(['S-1', 'S-2']);
    expect(e.save(['S-1'])).toEqual([{ id: 'S-9', updates: { metadata: { dependencies: { blockedBy: [{ storyId: 'S-1' }] } } } }]);
  });

  it('counts them when looking for cycles', () => {
    expect(dependentsOf([...all, plain], 'S-2').has('S-9')).toBe(true);
  });
});
