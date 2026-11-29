// ─── Blocking reasons ───────────────────────────────────────────────────────
// Turns harness evaluation results into human-readable "why was this blocked"
// lines. Kept separate from policy-engine.ts so callers that mock the engine
// module in tests still get the real formatter.

import type { EvaluationResult } from './policy-engine';

/**
 * One `policyId: reason` line per failure of each *blocking* policy that
 * failed. Passing and advisory results are left out. A blocking failure
 * without a message (or without a `failures` array at all) is reported by
 * its policy id alone.
 */
export function describeBlockingFailures(results: readonly EvaluationResult[]): string[] {
  return results
    .filter(r => !r.passed && r.severity === 'blocking')
    .flatMap(r => (r.failures?.length ? r.failures.map(f => `${r.policyId}: ${f}`) : [r.policyId]));
}
