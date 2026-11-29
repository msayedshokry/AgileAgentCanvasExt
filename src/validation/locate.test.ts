// ─── Unit tests: locating artifact ids in files (for Problems-panel ranges) ─

import { describe, it, expect } from 'vitest';
import { locateArtifactIds } from './locate';

describe('locateArtifactIds', () => {
  const files = [
    { path: 'planning/epics.json', text: '{\n  "epics": [\n    {\n      "id": "EPIC-1",\n      "stories": [ { "id": "S-1.1" } ]\n    }\n  ]\n}' },
    { path: 'solutioning/requirements.json', text: '{\n  "functional": [\n    {  "id" :"FR-1", "title": "x" }\n  ]\n}' },
    { path: 'planning/prd.json', text: '{ "id": "FR-1" }' },
  ];

  it('finds the line and column of each id', () => {
    const found = locateArtifactIds(files, ['EPIC-1', 'S-1.1']);
    expect(found.get('EPIC-1')).toEqual({ path: 'planning/epics.json', line: 3, column: 6 });
    expect(found.get('S-1.1')).toEqual({ path: 'planning/epics.json', line: 4, column: 21 });
  });

  it('prefers the first file in the list when an id appears in several', () => {
    expect(locateArtifactIds(files, ['FR-1']).get('FR-1')?.path).toBe('solutioning/requirements.json');
  });

  it('matches ids exactly, escaping regex characters', () => {
    const text = '{ "id": "S-1x1" }\n{ "id": "S-1.1" }';
    expect(locateArtifactIds([{ path: 'a.json', text }], ['S-1.1']).get('S-1.1')).toEqual({ path: 'a.json', line: 1, column: 2 });
  });

  it('leaves out ids that are not found', () => {
    expect(locateArtifactIds(files, ['NOPE']).has('NOPE')).toBe(false);
  });
});
