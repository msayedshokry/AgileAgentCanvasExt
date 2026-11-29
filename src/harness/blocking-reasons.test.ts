// ─── Unit tests: describeBlockingFailures ────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { describeBlockingFailures } from './blocking-reasons';
import type { EvaluationResult } from './policy-engine';

function result(overrides: Partial<EvaluationResult>): EvaluationResult {
  return {
    policyId: 'p',
    passed: true,
    failures: [],
    fixed: false,
    severity: 'blocking',
    timestamp: '2026-11-29T00:00:00.000Z',
    ...overrides,
  };
}

describe('describeBlockingFailures', () => {
  it('returns one "policy: reason" line per failure of each blocking policy', () => {
    const lines = describeBlockingFailures([
      result({ policyId: 'story-relations', passed: false, failures: ['Parent epic E-1 is "draft"', 'Blocked by S-0'] }),
    ]);
    expect(lines).toEqual(['story-relations: Parent epic E-1 is "draft"', 'story-relations: Blocked by S-0']);
  });

  it('leaves out policies that passed', () => {
    const lines = describeBlockingFailures([
      result({ policyId: 'schema-conformance' }),
      result({ policyId: 'story-relations', passed: false, failures: ['Blocked by S-0'] }),
    ]);
    expect(lines).toEqual(['story-relations: Blocked by S-0']);
  });

  it('leaves out advisory failures', () => {
    const lines = describeBlockingFailures([
      result({ policyId: 'no-placeholders', passed: false, severity: 'advisory', failures: ['Contains placeholder: "TODO"'] }),
    ]);
    expect(lines).toEqual([]);
  });

  it('falls back to the policy id when a blocking failure has no message', () => {
    expect(describeBlockingFailures([result({ policyId: 'custom', passed: false })])).toEqual(['custom']);
  });

  it('tolerates a result with no failures array', () => {
    const bare = { policyId: 'custom', passed: false, severity: 'blocking' } as unknown as EvaluationResult;
    expect(describeBlockingFailures([bare])).toEqual(['custom']);
  });
});
