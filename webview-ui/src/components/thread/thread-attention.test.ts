import { describe, it, expect } from 'vitest';
import { attentionByCard } from './thread-attention';

describe('attentionByCard', () => {
  it('keys the board inbox by card and skips malformed items', () => {
    const map = attentionByCard([
      { artifactId: 'S-1', kind: 'question', reason: 'Dev asks a question', details: ['8 or 12?', 3] },
      { kind: 'question' },
      'junk',
    ]);
    expect([...map.keys()]).toEqual(['S-1']);
    expect(map.get('S-1')).toEqual({ kind: 'question', reason: 'Dev asks a question', details: ['8 or 12?'] });
    expect(attentionByCard(undefined).size).toBe(0);
  });
});
