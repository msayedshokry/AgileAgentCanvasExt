import { describe, it, expect } from 'vitest';
import { threadTargetOf } from './show-thread';

describe('threadTargetOf', () => {
  it('takes a plain id (card page, other commands)', () => {
    expect(threadTargetOf(' S-1.2 ')).toBe('S-1.2');
  });

  it('reads a Next Up row', () => {
    expect(threadTargetOf({ kind: 'row', row: { id: 'S-1.2', gap: 'fix' } })).toBe('S-1.2');
  });

  it('reads an artifacts tree item from its selectArtifact(type, id) command', () => {
    expect(threadTargetOf({ label: 'Epic', command: { command: 'agileagentcanvas.selectArtifact', arguments: ['epic', 'EPIC-1'] } })).toBe('EPIC-1');
  });

  it('returns null when there is no card (palette, category nodes)', () => {
    expect(threadTargetOf(undefined)).toBeNull();
    expect(threadTargetOf({ label: 'Epics', command: { command: 'agileagentcanvas.openCanvas' } })).toBeNull();
    expect(threadTargetOf('')).toBeNull();
  });
});
