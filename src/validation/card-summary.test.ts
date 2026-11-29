// ─── Unit tests: per-card validation summaries for the canvas ───────────────

import { describe, it, expect } from 'vitest';
import { attachValidationSummaries } from './card-summary';
import type { ValidationFinding, ValidationReport } from './types';

function finding(artifactId: string, severity: ValidationFinding['severity'], message: string): ValidationFinding {
  return { ruleId: 'unverified-requirement', severity, artifactId, artifactType: 'requirement', message, hint: 'h' };
}

function report(findings: ValidationFinding[]): ValidationReport {
  return { findings, counts: { error: 0, warning: 0 }, artifactCount: 0 };
}

describe('attachValidationSummaries', () => {
  it('adds counts and messages to cards that have findings, and leaves the rest alone', () => {
    const cards = [{ id: 'FR-1', title: 'A' }, { id: 'FR-2', title: 'B' }];
    const out = attachValidationSummaries(cards, report([
      finding('FR-1', 'error', 'broken'),
      finding('FR-1', 'warning', 'untested'),
    ]));
    expect(out[0]).toEqual({ id: 'FR-1', title: 'A', validation: { errors: 1, warnings: 1, messages: ['broken', 'untested'] } });
    expect(out[1]).toBe(cards[1]);
  });

  it('does not mutate the input cards', () => {
    const cards = [{ id: 'FR-1' }];
    attachValidationSummaries(cards, report([finding('FR-1', 'warning', 'w')]));
    expect(cards[0]).toEqual({ id: 'FR-1' });
  });

  it('replaces a stale summary when an artifact no longer has findings', () => {
    const cards = [{ id: 'FR-1', validation: { errors: 0, warnings: 1, messages: ['old'] } }];
    expect(attachValidationSummaries(cards, report([]))[0]).toEqual({ id: 'FR-1' });
  });
});
