// ─── Unit tests: test results, code links, decisions, rule severities ───────

import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { BmadArtifacts } from '../types';
import { RULE_IDS, validateProject } from './validate';
import { buildProjectIndex } from './project-index';
import { traceElement } from './queries';
import { fileExistsUnder, parseRuleSettings, setValidationConfig, workspaceRelative } from './config';
import type { ValidationConfig } from './config';
import { QUERY_NAMES } from './tool-handlers';
import { PROCESS_ROLES } from './next-up';

type Loose = Record<string, unknown>;
const ac = [{ id: 'AC-1' }];

function project(parts: { story?: Loose; tests?: Loose[]; nonFunctional?: Loose[]; decisions?: Loose[] } = {}): BmadArtifacts {
  return {
    projectName: 'T',
    currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: parts.nonFunctional ?? [], additional: [] },
    epics: [{
      id: 'EPIC-1', title: 'Ordering', status: 'in-progress', functionalRequirements: ['FR-1'],
      nonFunctionalRequirements: (parts.nonFunctional ?? []).map(r => r.id),
      stories: [{ id: 'S-1.1', title: 'Place order', status: 'in-progress', acceptanceCriteria: ac, requirementRefs: ['FR-1'], ...parts.story }],
    }],
    testCases: parts.tests ?? [{ id: 'TC-1', title: 'Order two', status: 'passed', relatedRequirements: ['FR-1'] }],
    architecture: { decisions: parts.decisions ?? [] },
  } as unknown as BmadArtifacts;
}

function ruleIds(state: BmadArtifacts, config: ValidationConfig = {}): string[] {
  return validateProject(state, config).findings.map(f => `${f.severity}:${f.ruleId}:${f.artifactId}`);
}

afterEach(() => setValidationConfig({}));

describe('test results', () => {
  it('warns about a failing test case, in either spelling', () => {
    expect(ruleIds(project({ tests: [{ id: 'TC-1', title: 'T', status: 'failed', relatedRequirements: ['FR-1'] }] })))
      .toContain('warning:failing-test-case:TC-1');
    expect(ruleIds(project({ tests: [{ id: 'TC-1', title: 'T', status: 'FAIL', relatedRequirements: ['FR-1'] }] })))
      .toContain('warning:failing-test-case:TC-1');
  });

  it('warns when a requirement has tests but none has passed', () => {
    const tests = [
      { id: 'TC-1', title: 'T', status: 'draft', relatedRequirements: ['FR-1'] },
      { id: 'TC-2', title: 'T', status: 'failed', relatedRequirements: ['FR-1'] },
    ];
    expect(ruleIds(project({ tests }))).toEqual(['warning:failing-test-case:TC-2', 'warning:unproven-requirement:FR-1']);
  });

  it('counts a requirement as proven once any of its tests passed ("pass" too)', () => {
    const tests = [
      { id: 'TC-1', title: 'T', status: 'pass', relatedRequirements: ['FR-1'] },
      { id: 'TC-2', title: 'T', status: 'draft', relatedRequirements: ['FR-1'] },
    ];
    expect(ruleIds(project({ tests }))).toEqual([]);
  });
});

describe('code links', () => {
  it('warns when a done story lists no changed files', () => {
    expect(ruleIds(project({ story: { status: 'done' } }))).toEqual(['warning:done-story-without-code:S-1.1']);
    expect(ruleIds(project({ story: { status: 'done', devAgentRecord: { filesModified: [{ path: 'old.ts', action: 'deleted' }] } } })))
      .toEqual(['warning:done-story-without-code:S-1.1']);
    expect(ruleIds(project({ story: { status: 'done', devAgentRecord: { filesModified: ['src/order.ts'] } } }))).toEqual([]);
  });

  it('checks listed files against the workspace only when it can', () => {
    const state = project({ story: { devAgentRecord: { filesModified: ['src/order.ts', { path: 'src/gone.ts', action: 'modified' }] } } });
    expect(ruleIds(state)).toEqual([]);
    const report = validateProject(state, { fileExists: p => p === 'src/order.ts' });
    expect(report.findings.map(f => `${f.ruleId}:${f.artifactId}:${f.message}`)).toEqual([
      'missing-code-file:S-1.1:Lists src/gone.ts as changed, but that file is not in the workspace',
    ]);
  });

  it("traces a requirement down to the files its stories changed", () => {
    const state = project({ story: { devAgentRecord: { filesModified: [{ path: 'src/order.ts', action: 'created', description: 'Order service' }] } } });
    const rows = traceElement(buildProjectIndex(state), 'FR-1')!;
    expect(rows.filter(r => r.type === 'file')).toEqual([
      { direction: 'downstream', id: 'src/order.ts', type: 'file', status: 'created', title: 'Order service' },
    ]);
  });
});

describe('architecture decisions', () => {
  const nfr = [{ id: 'NFR-1', title: 'Fast', verificationMethod: 'analysis' }];

  it('errors on a decision that names a requirement that does not exist', () => {
    const decisions = [{ id: 'ADR-1', title: 'Cache', status: 'accepted', relatedRequirements: ['NFR-9'] }];
    expect(ruleIds(project({ decisions }))).toEqual(['error:dangling-reference:ADR-1']);
  });

  it('reports NFRs without a decision only when the rule is turned on', () => {
    const decisions = [{ id: 'ADR-1', title: 'Cache', status: 'superseded', relatedRequirements: ['NFR-1'] }];
    expect(ruleIds(project({ nonFunctional: nfr, decisions }))).toEqual([]);
    expect(ruleIds(project({ nonFunctional: nfr, decisions }), { rules: { 'nfr-without-decision': 'warning' } }))
      .toEqual(['warning:nfr-without-decision:NFR-1']);
    const accepted = [{ ...decisions[0], status: 'accepted' }];
    expect(ruleIds(project({ nonFunctional: nfr, decisions: accepted }), { rules: { 'nfr-without-decision': 'warning' } })).toEqual([]);
  });

  it('traces an NFR to its decision and back', () => {
    const decisions = [{ id: 'ADR-1', title: 'Cache', status: 'accepted', relatedRequirements: ['NFR-1'] }];
    const index = buildProjectIndex(project({ nonFunctional: nfr, decisions }));
    expect(traceElement(index, 'NFR-1')!.map(r => `${r.direction} ${r.id} ${r.type}`)).toContain('downstream ADR-1 decision');
    expect(traceElement(index, 'ADR-1')!.map(r => `${r.direction} ${r.id}`)).toEqual(['upstream NFR-1']);
  });
});

describe('rule severities', () => {
  const failing = project({ tests: [{ id: 'TC-1', title: 'T', status: 'failed', relatedRequirements: ['FR-1'] }] });

  it('raises, lowers or turns off a rule', () => {
    expect(ruleIds(failing, { rules: { 'failing-test-case': 'error' } })).toEqual([
      'error:failing-test-case:TC-1', 'warning:unproven-requirement:FR-1',
    ]);
    expect(ruleIds(failing, { rules: { 'failing-test-case': 'off', 'unproven-requirement': 'off' } })).toEqual([]);
  });

  it('uses the current config when none is passed', () => {
    setValidationConfig({ rules: { 'unproven-requirement': 'off' } });
    expect(validateProject(failing).findings.map(f => f.ruleId)).toEqual(['failing-test-case']);
  });

  it('parses settings, keeping valid entries and naming the rest', () => {
    expect(parseRuleSettings({ 'failing-test-case': 'error', 'no-such-rule': 'off', 'orphan-test-case': 'loud' }, RULE_IDS)).toEqual({
      rules: { 'failing-test-case': 'error' },
      ignored: ['no-such-rule', 'orphan-test-case'],
    });
    expect(parseRuleSettings(['error'], RULE_IDS)).toEqual({ rules: {}, ignored: [] });
  });
});

describe('package.json stays in step with the code', () => {
  type Schema = { properties?: Record<string, Schema>; enum?: string[] };
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')) as {
    contributes: {
      configuration: { properties: Record<string, Schema> } | Array<{ properties: Record<string, Schema> }>;
      languageModelTools: Array<{ name: string; inputSchema: Schema }>;
    };
  };
  const tool = (name: string) => pkg.contributes.languageModelTools.find(t => t.name === name)!.inputSchema.properties!;

  it('the validation.rules setting lists exactly the rules validation knows', () => {
    const sections = [pkg.contributes.configuration].flat();
    const setting = sections.map(c => c.properties['agileagentcanvas.validation.rules']).find(Boolean);
    expect(Object.keys(setting?.properties ?? {})).toEqual([...RULE_IDS]);
  });

  it('the LM tools offer every rule, query and role', () => {
    expect(tool('agileagentcanvas_validate').rule.enum).toEqual([...RULE_IDS]);
    expect(tool('agileagentcanvas_validation_query').name.enum).toEqual([...QUERY_NAMES]);
    expect(tool('agileagentcanvas_validation_query').role.enum).toEqual([...PROCESS_ROLES]);
  });
});

describe('file checks stay inside the workspace', () => {
  it('normalises workspace paths and refuses ones that leave it', () => {
    expect(workspaceRelative('src\\order.ts')).toBe('src/order.ts');
    expect(workspaceRelative('./src/../src/a.ts')).toBe('src/a.ts');
    for (const outside of ['../secret', '/etc/passwd', 'C:\\Users\\x\\.aws\\credentials', '\\\\host\\share\\x', 'src/../../x', '']) {
      expect(workspaceRelative(outside)).toBeNull();
    }
  });

  it('never touches the disk for outside paths, and caches lookups briefly', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-files-'));
    try {
      fs.writeFileSync(path.join(root, 'a.ts'), '');
      let t = 0;
      const exists = fileExistsUnder(root, () => t);
      expect(exists('a.ts')).toBe(true);
      expect(exists('..\\' + path.basename(root) + '\\a.ts')).toBe(false);
      fs.rmSync(path.join(root, 'a.ts'));
      expect(exists('a.ts')).toBe(true); // cached
      t = 10_000;
      expect(exists('a.ts')).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('says when a listed path is outside the workspace', () => {
    const state = project({ story: { devAgentRecord: { filesModified: ['../../etc/passwd'] } } });
    expect(validateProject(state, { fileExists: () => false }).findings.map(f => f.message)).toEqual([
      'Lists ../../etc/passwd as changed, but that path is outside the workspace',
    ]);
  });

  it('accepts the usual spellings of removed files and padded test statuses', () => {
    const state = project({
      story: { status: 'done', devAgentRecord: { filesModified: [{ path: 'old.ts', action: ' Removed ' }] } },
      tests: [{ id: 'TC-1', title: 'T', status: 'passed ', relatedRequirements: ['FR-1'] }],
    });
    expect(ruleIds(state, { fileExists: () => false })).toEqual(['warning:done-story-without-code:S-1.1']);
  });
});

describe('use cases and risks', () => {
  function withLinks(useCase: Record<string, unknown>, risk: Record<string, unknown>): BmadArtifacts {
    const state = project();
    return {
      ...state,
      epics: [{ ...state.epics![0], useCases: [{ id: 'UC-1', title: 'Order', ...useCase }] }],
      risks: { id: 'risks', risks: [{ id: 'RISK-1', risk: 'Outage', ...risk }] },
    } as unknown as BmadArtifacts;
  }

  it('reports links from use cases and risks that point at nothing', () => {
    const state = withLinks({ relatedRequirements: ['FR-1', 'FR-9'], relatedStories: ['S-9.9'], relatedEpic: 'EPIC-7' }, { relatedRequirements: ['NFR-404'] });
    expect(validateProject(state, {}).findings.filter(f => f.ruleId === 'dangling-reference').map(f => `${f.artifactType} ${f.artifactId} ${f.message}`)).toEqual([
      'use-case UC-1 relatedRequirements points to FR-9, which does not exist',
      'use-case UC-1 relatedStories points to S-9.9, which does not exist',
      'use-case UC-1 relatedEpic points to EPIC-7, which does not exist',
      'risk RISK-1 relatedRequirements points to NFR-404, which does not exist',
    ]);
  });

  it('traces a requirement to the use cases and risks that name it', () => {
    const index = buildProjectIndex(withLinks({ relatedRequirements: ['FR-1'] }, { relatedRequirements: ['FR-1'] }));
    const down = traceElement(index, 'FR-1')!.filter(r => r.direction === 'downstream').map(r => `${r.id} ${r.type}`);
    expect(down).toEqual(expect.arrayContaining(['UC-1 use-case', 'RISK-1 risk']));
    expect(traceElement(index, 'UC-1')!.map(r => `${r.direction} ${r.id}`)).toEqual(['upstream FR-1', 'upstream EPIC-1']);
  });
});

describe('UX journeys and wireframes', () => {
  it('traces a requirement to the journeys and wireframes that cover it, and reports broken links', () => {
    const state = {
      ...project(),
      uxDesigns: [{ id: 'ux-1', content: {
        userJourneys: [{ id: 'UJ-1', name: 'Checkout', relatedRequirements: ['FR-1'], relatedStories: ['S-1.1'] }],
        wireframes: [{ id: 'WF-1', name: 'Cart', relatedRequirements: ['FR-404'] }],
      } }],
    } as unknown as BmadArtifacts;
    const index = buildProjectIndex(state);
    expect(traceElement(index, 'FR-1')!.filter(r => r.direction === 'downstream').map(r => `${r.id} ${r.type}`)).toContain('UJ-1 ux');
    expect(validateProject(state, {}).findings.filter(f => f.ruleId === 'dangling-reference').map(f => `${f.artifactType} ${f.artifactId} ${f.message}`))
      .toEqual(['ux WF-1 relatedRequirements points to FR-404, which does not exist']);
  });
});

describe('acceptance criteria coverage', () => {
  const withCriteria = (tests: Loose[], status = 'in-progress') => project({
    story: { status, acceptanceCriteria: [{ id: 'AC-1.1.1' }, { id: 'AC-1.1.2' }, { given: 'no id' }] },
    tests,
  });

  it('accepts acceptance criterion ids in relatedRequirements (not a broken reference)', () => {
    const state = withCriteria([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1', 'AC-1.1.1'] }]);
    expect(ruleIds(state).filter(r => r.includes('dangling'))).toEqual([]);
    const index = buildProjectIndex(state);
    expect(traceElement(index, 'TC-1')!.map(r => r.id)).toContain('S-1.1');
  });

  it('names each uncovered criterion of a committed story once the project links tests to criteria', () => {
    const state = withCriteria([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1', 'AC-1.1.1'] }]);
    expect(validateProject(state, {}).findings.filter(f => f.ruleId === 'untested-acceptance-criterion').map(f => f.message))
      .toEqual(['Acceptance criterion AC-1.1.2 is not covered by any test case']);
  });

  it('stays quiet for draft stories, and for projects that do not link tests to criteria yet', () => {
    expect(ruleIds(withCriteria([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['AC-1.1.1', 'FR-1'] }], 'draft'))
      .filter(r => r.includes('untested-acceptance'))).toEqual([]);
    expect(ruleIds(withCriteria([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }]))
      .filter(r => r.includes('untested-acceptance'))).toEqual([]);
  });

  it('runs from the start when the rule is set explicitly', () => {
    const state = withCriteria([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }]);
    expect(ruleIds(state, { rules: { 'untested-acceptance-criterion': 'error' } }).filter(r => r.includes('untested-acceptance')))
      .toEqual(['error:untested-acceptance-criterion:S-1.1', 'error:untested-acceptance-criterion:S-1.1']);
  });
});

describe('acceptance criteria ids shared across stories', () => {
  function twoStories(tests: Loose[]): BmadArtifacts {
    const base = project({ tests });
    return {
      ...base,
      epics: [{ ...base.epics![0], stories: [
        { id: 'S-1.1', title: 'A', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] },
        { id: 'S-1.2', title: 'B', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] },
      ] }],
    } as unknown as BmadArtifacts;
  }

  it("counts a test for its own story's AC-1 only, and asks for storyId when it names none", () => {
    const state = twoStories([{ id: 'TC-1', title: 'T', status: 'passed', storyId: 'S-1.2', relatedRequirements: ['FR-1', 'AC-1'] }]);
    expect(validateProject(state, {}).findings.filter(f => f.ruleId === 'untested-acceptance-criterion').map(f => f.artifactId)).toEqual(['S-1.1']);
    expect(traceElement(buildProjectIndex(state), 'TC-1')!.map(r => r.id)).toContain('S-1.2');
    const loose = twoStories([{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1', 'AC-1'] }]);
    expect(validateProject(loose, {}).findings.find(f => f.ruleId === 'dangling-reference')?.message)
      .toBe('relatedRequirements names AC-1, which several stories have');
  });
});
