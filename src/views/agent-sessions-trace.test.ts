import { describe, it, expect } from 'vitest';
import { traceTarget } from './agent-sessions-trace';

describe('what "View trace" opens for an Agent Sessions row', () => {
  it("a run on a card opens that card's conversation", () => {
    expect(traceTarget('term:term-aac-kanban-dev-executor-S-1.3-1796497521175', 'S-1.3'))
      .toEqual({ kind: 'card', artifactId: 'S-1.3' });
  });

  it('other rows open the trace under the id the recorder used (no row prefix)', () => {
    expect(traceTarget('term:term-x-1')).toEqual({ kind: 'trace', sessionId: 'term-x-1' });
    expect(traceTarget('health:abc')).toEqual({ kind: 'trace', sessionId: 'abc' });
    expect(traceTarget('acp-session-7')).toEqual({ kind: 'trace', sessionId: 'acp-session-7' });
  });

  it('nothing to open without an id', () => {
    expect(traceTarget(undefined)).toBeNull();
    expect(traceTarget('')).toBeNull();
  });
});
