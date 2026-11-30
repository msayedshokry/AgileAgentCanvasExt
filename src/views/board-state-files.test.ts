import { describe, it, expect } from 'vitest';
import { isBoardStateFile } from './board-state-files';

describe('isBoardStateFile', () => {
  it("treats the board's own state as not an artifact change", () => {
    expect(isBoardStateFile('C:\\p\\.agileagentcanvas-context\\terminal-sessions.json')).toBe(true);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/_terminal-output/prompts/S-1.mcp.json')).toBe(true);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/.autopilot-claims/a.json')).toBe(true);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/agent-team.json')).toBe(true);
    // The board's run log and cost log are not an agent's work either.
    expect(isBoardStateFile('/p/.agileagentcanvas-context/agent-run-history.jsonl')).toBe(true);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/cost-tracking.jsonl')).toBe(true);
    // Validation's coverage history and release baselines are not artifacts either (no reload, not loaded).
    expect(isBoardStateFile('/p/.agileagentcanvas-context/coverage-history.json')).toBe(true);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/baselines/v1.2.json')).toBe(true);
  });

  it('still reports changes to artifacts', () => {
    expect(isBoardStateFile('/p/.agileagentcanvas-context/planning/epics.json')).toBe(false);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/epics/epic-1/stories/S-1.1.json')).toBe(false);
    expect(isBoardStateFile('/p/.agileagentcanvas-context/vision.json')).toBe(false);
  });
});
