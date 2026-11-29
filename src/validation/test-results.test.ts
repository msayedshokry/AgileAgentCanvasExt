// ─── Unit tests: test results from JUnit XML ────────────────────────────────

import { describe, it, expect } from 'vitest';
import type { BmadArtifacts, TestCase } from '../types';
import { matchResults, mentionsId, parseJUnit, withResults } from './test-results';

const REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="orders" tests="5">
    <testcase classname="orders.spec.ts" name="TC-1 places an order &amp; pays" time="0.01"/>
    <testcase classname="orders.spec.ts" name="TC-2 refunds">
      <failure message="expected 200">AssertionError</failure>
    </testcase>
    <testcase classname="1.1-ACC-001" name="creates a task"></testcase>
    <testcase classname="orders.spec.ts" name="TC-3 later"><skipped/></testcase>
    <!-- <testcase name="TC-4 commented out"/> -->
    <testcase classname="misc" name="unrelated helper"/>
  </testsuite>
</testsuites>`;

const tcs = ['TC-1', 'TC-2', 'TC-3', 'TC-4', 'TC-10', '1.1-ACC-001'].map(id => ({ id, title: id }) as TestCase);

describe('parseJUnit', () => {
  it('reads every testcase with its outcome, decoding entities and skipping comments', () => {
    expect(parseJUnit(REPORT)).toEqual([
      { classname: 'orders.spec.ts', name: 'TC-1 places an order & pays', outcome: 'passed' },
      { classname: 'orders.spec.ts', name: 'TC-2 refunds', outcome: 'failed' },
      { classname: '1.1-ACC-001', name: 'creates a task', outcome: 'passed' },
      { classname: 'orders.spec.ts', name: 'TC-3 later', outcome: 'skipped' },
      { classname: 'misc', name: 'unrelated helper', outcome: 'passed' },
    ]);
  });

  it('treats <error> as a failure and tolerates single quotes', () => {
    expect(parseJUnit(`<testcase name='TC-9 x'><error/></testcase>`)).toEqual([{ classname: '', name: 'TC-9 x', outcome: 'failed' }]);
  });
});

describe('mentionsId', () => {
  it('matches whole ids only', () => {
    expect(mentionsId('TC-1 places', 'TC-1')).toBe(true);
    expect(mentionsId('[TC-1] places', 'TC-1')).toBe(true);
    expect(mentionsId('TC-10 places', 'TC-1')).toBe(false);
    expect(mentionsId('XTC-1 places', 'TC-1')).toBe(false);
    expect(mentionsId('see TC-1.', 'TC-1')).toBe(true);
  });
});

describe('matchResults', () => {
  it('maps results to test cases; a failure wins; skipped and unmatched leave statuses alone', () => {
    const results = [...parseJUnit(REPORT), { classname: 'x', name: 'TC-1 again', outcome: 'failed' as const }];
    const { statuses, unmatched } = matchResults(tcs, results);
    expect(Object.fromEntries(statuses)).toEqual({ 'TC-1': 'failed', 'TC-2': 'failed', '1.1-ACC-001': 'passed' });
    expect(unmatched).toBe(1);
  });

  it('applies results to a copy of the project', () => {
    const state = { testCases: [{ id: 'TC-1', title: 'a', status: 'draft' }] } as unknown as BmadArtifacts;
    const next = withResults(state, new Map([['TC-1', 'passed']]));
    expect(next.testCases![0].status).toBe('passed');
    expect(state.testCases![0].status).toBe('draft');
  });
});
