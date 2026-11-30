import { describe, it, expect } from 'vitest';
import type { ValidationFinding } from '../validation/types';
import { attachCardFixes, fixesByCard } from './card-fixes';

const finding = (ruleId: string, artifactId: string, message: string) =>
  ({ ruleId, severity: 'warning', artifactId, artifactType: 'story', message, hint: '' }) as ValidationFinding;

describe('fixesByCard', () => {
  const findings = [
    finding('dangling-reference', 'S-1', 'References FR-9, which does not exist'),
    finding('untested-acceptance-criterion', 'S-1', 'Acceptance criterion AC-2 is not covered by any test case'),
    finding('epic-without-stories', 'E-1', 'Epic has no stories'),
  ];

  it('attaches the fixes the planner offers, with the criterion for draft tests', () => {
    const fixes = fixesByCard(findings, f => (
      f.ruleId === 'dangling-reference' ? { kind: 'fix', title: 'Remove the reference to FR-9' }
        : f.ruleId === 'untested-acceptance-criterion' ? { kind: 'draft-test', title: 'Create a draft test case' } : null));
    expect(fixes.get('S-1')).toEqual([
      { message: 'References FR-9, which does not exist', kind: 'fix', title: 'Remove the reference to FR-9' },
      { message: 'Acceptance criterion AC-2 is not covered by any test case', kind: 'draft-test', title: 'Create a draft test case', ac: 'AC-2' },
    ]);
    expect(fixes.has('E-1')).toBe(false);
  });

  it('skips a finding whose planner throws, keeping the others', () => {
    const fixes = fixesByCard(findings, f => {
      if (f.ruleId === 'dangling-reference') throw new Error('odd JSON');
      return { kind: 'draft-test', title: 'Draft' };
    });
    expect(fixes.get('S-1')!.map(x => x.kind)).toEqual(['draft-test']);
  });

  it('adds fixes only to the cards that have some', () => {
    const cards = attachCardFixes([{ id: 'S-1' }, { id: 'E-1' }], new Map([['S-1', [{ message: 'm', kind: 'fix' as const, title: 't' }]]]));
    expect(cards[0].fixes).toHaveLength(1);
    expect(cards[1]).toEqual({ id: 'E-1' });
  });
});
