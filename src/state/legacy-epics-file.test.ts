// ─── Unit tests: retiring the old single-file epics ─────────────────────────

import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { isLegacyEpicsFile } from './legacy-epics-file';

const out = path.resolve('/proj/.ctx');

describe('isLegacyEpicsFile', () => {
  it('is true for a different epics file inside the output folder', () => {
    expect(isLegacyEpicsFile(path.join(out, 'planning', 'epics.json'), path.join(out, 'epics.json'), out)).toBe(true);
  });

  it('is false for the manifest itself, no previous file, or a file outside the folder', () => {
    expect(isLegacyEpicsFile(path.join(out, 'epics.json'), path.join(out, 'epics.json'), out)).toBe(false);
    expect(isLegacyEpicsFile(undefined, path.join(out, 'epics.json'), out)).toBe(false);
    expect(isLegacyEpicsFile(path.resolve('/elsewhere/epics.json'), path.join(out, 'epics.json'), out)).toBe(false);
  });
});
