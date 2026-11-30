// ─── Unit tests: validation findings for CI ─────────────────────────────────

import { describe, it, expect } from 'vitest';
import { placeOf, toGithubAnnotations, toSarif } from './ci-formats';
import type { FindingPlace } from './ci-formats';
import type { ValidationFinding } from './types';

const findings: ValidationFinding[] = [
  { ruleId: 'dangling-reference', severity: 'error', artifactId: 'S-1.2', artifactType: 'story', message: 'requirementRefs points to FR-9, which does not exist', hint: 'Create FR-9, or fix it', ref: { field: 'requirementRefs', target: 'FR-9' } },
  { ruleId: 'unverified-requirement', severity: 'warning', artifactId: 'FR-5', artifactType: 'requirement', message: 'Requirement "Plan: 50%, now" has no test case', hint: 'Write test cases' },
];
const places: Record<string, FindingPlace> = { 'S-1.2': { file: '.ctx/epics/epic-1/stories/S-1.2.json', line: 3 } };
const place = (f: ValidationFinding) => places[f.artifactId];

describe('toGithubAnnotations', () => {
  it('writes one workflow command per finding, on the artifact line when known, escaping data and properties', () => {
    expect(toGithubAnnotations(findings, place).split('\n')).toEqual([
      '::error file=.ctx/epics/epic-1/stories/S-1.2.json,line=3,title=dangling-reference S-1.2::S-1.2: requirementRefs points to FR-9, which does not exist. Create FR-9, or fix it',
      '::warning title=unverified-requirement FR-5::FR-5: Requirement "Plan: 50%25, now" has no test case. Write test cases',
      '',
    ]);
    expect(toGithubAnnotations([], place)).toBe('');
  });

  it('keeps a finding on one line even when its text has line breaks', () => {
    const out = toGithubAnnotations([{ ...findings[1], message: 'two\nlines' }], place);
    expect(out.trim().split('\n')).toHaveLength(1);
    expect(out).toContain('two%0Alines');
  });
});

describe('placeOf', () => {
  it('gives no place for an artifact outside the working directory', () => {
    const f = findings[0];
    const at = new Map([['S-1.2', { path: '/x/a.json', line: 2 }]]) as never;
    expect(placeOf(f, at, () => 'ctx/a.json')).toEqual({ file: 'ctx/a.json', line: 3 });
    expect(placeOf(f, at, () => '../other/a.json')).toBeUndefined();
    expect(placeOf(f, at, () => 'D:\\other\\a.json')).toBeUndefined();
  });
});

describe('toSarif', () => {
  it('writes SARIF 2.1.0 with one rule per rule id and a location when known', () => {
    const sarif = JSON.parse(toSarif(findings, place));
    expect(sarif.version).toBe('2.1.0');
    const run = sarif.runs[0];
    expect(run.tool.driver.rules.map((r: { id: string }) => r.id)).toEqual(['dangling-reference', 'unverified-requirement']);
    expect(run.results[0]).toMatchObject({
      ruleId: 'dangling-reference', ruleIndex: 0, level: 'error',
      locations: [{ physicalLocation: { artifactLocation: { uri: '.ctx/epics/epic-1/stories/S-1.2.json', uriBaseId: '%SRCROOT%' }, region: { startLine: 3 } } }],
      partialFingerprints: { artifactRule: 'dangling-reference/S-1.2/FR-9' },
    });
    expect(run.results[1].level).toBe('warning');
    expect(run.results[1].locations).toBeUndefined();
  });
});
