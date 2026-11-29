// Which workflow a session ran, for entries written after it (an abandoned run).
import { describe, it, expect } from 'vitest';
import { workflowOfSession, type TraceEntry } from './trace-recorder';

const entry = (over: Partial<TraceEntry> & { decision?: string }): TraceEntry => ({
  timestamp: '2026-11-29T10:00:00Z', sessionId: 's', type: 'decision', agent: 'terminal-claude',
  ...over, data: { decision: over.decision, ...over.data },
});

describe('the workflow a session ran', () => {
  it("is the latest run's workflowName tag", () => {
    expect(workflowOfSession([
      entry({ decision: 'started aac-create-prd via pty (claude, sandboxed)', workflowName: 'aac-create-prd' }),
      entry({ decision: 'completed aac-create-prd (pty exited)' }),
      entry({ decision: 'started aac-dev-story via pty (claude, sandboxed)', workflowName: 'aac-dev-story' }),
      entry({ type: 'tool_call', agent: 'x' }),
    ])).toBe('aac-dev-story');
  });

  it('comes from the decision text for runs started before they were tagged', () => {
    expect(workflowOfSession([entry({ decision: 'started aac-dev-story via vscode-terminal (codex, full)' })])).toBe('aac-dev-story');
  });

  it('is unknown when the session never started a run', () => {
    expect(workflowOfSession([entry({ decision: 'abandoned' }), entry({ type: 'tool_call' })])).toBeUndefined();
    expect(workflowOfSession([])).toBeUndefined();
  });
});
