// ─── Unit tests: aac CLI (argument parsing, folder discovery, output, exit codes) ─

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// Tests must not depend on this repository's own git history.
vi.mock('../validation/git-history', async (orig) => ({ ...(await orig<typeof import('../validation/git-history')>()), readGitHistorySync: () => [] }));
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BmadArtifacts } from '../types';
import { applyProjectConfig, findOutputFolder, findWorkspaceRoot, parseArgs, runCli } from './aac-cli';
import { getValidationConfig, setValidationConfig } from '../validation/config';

const state = {
  projectName: 'T',
  currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }, { id: 'FR-2', title: 'Refund' }], nonFunctional: [], additional: [] },
  epics: [{
    id: 'EPIC-1', title: 'Ordering', status: 'in-progress', functionalRequirements: ['FR-1', 'FR-2'],
    stories: [{ id: 'S-1.1', title: 'Place order', status: 'in-progress', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] }],
  }],
  testCases: [{ id: 'TC-1', title: 'Order two products', status: 'passed', relatedRequirements: ['FR-1'] }],
} as unknown as BmadArtifacts;

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) } };
}

const loader = (s: BmadArtifacts) => async () => s;

describe('parseArgs', () => {
  it('reads the command, positional and flags', () => {
    expect(parseArgs(['trace', 'FR-1', '--json', '--folder', 'x'])).toEqual({
      command: 'trace', positional: ['FR-1'], flags: { json: true, folder: 'x' },
    });
  });

  it('supports --flag=value', () => {
    expect(parseArgs(['validate', '--fail-on=warning']).flags).toEqual({ 'fail-on': 'warning' });
  });
});

describe('findOutputFolder', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-cli-')); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  it('walks up from the start directory to find .agileagentcanvas-context', () => {
    fs.mkdirSync(path.join(root, '.agileagentcanvas-context'));
    const deep = path.join(root, 'src', 'a');
    fs.mkdirSync(deep, { recursive: true });
    expect(findOutputFolder(deep)).toBe(path.join(root, '.agileagentcanvas-context'));
  });

  it('honours agileagentcanvas.outputFolder in .vscode/settings.json (comments allowed)', () => {
    fs.mkdirSync(path.join(root, '.vscode'));
    fs.mkdirSync(path.join(root, 'docs', 'specs'), { recursive: true });
    fs.writeFileSync(path.join(root, '.vscode', 'settings.json'), '{\n  // where artifacts live\n  "agileagentcanvas.outputFolder": "docs/specs"\n}');
    expect(findOutputFolder(root)).toBe(path.join(root, 'docs', 'specs'));
  });

  it('keeps glob keys that look like comments (e.g. "**/node_modules/**") when reading settings', () => {
    fs.mkdirSync(path.join(root, '.vscode'));
    fs.mkdirSync(path.join(root, 'specs'));
    fs.writeFileSync(path.join(root, '.vscode', 'settings.json'), [
      '{',
      '  "files.exclude": { "**/node_modules/**": true, "**/*.js": true }, /* block',
      '  comment */',
      '  "agileagentcanvas.outputFolder": "specs", // trailing comment',
      '  "search.exclude": { "dist/**": true },',
      '}',
    ].join('\n'));
    expect(findOutputFolder(root)).toBe(path.join(root, 'specs'));
  });

  it('returns null when nothing is found', () => {
    expect(findOutputFolder(root, root)).toBeNull();
  });
});

describe('runCli', () => {
  it('validate prints findings with hints and exits 0 when there are only warnings', async () => {
    const c = capture();
    const code = await runCli(['validate', '--folder', 'p'], c.io, loader(state));
    expect(code).toBe(0);
    const text = c.out.join('');
    expect(text).toContain('5 artifacts · 0 errors · 1 warning');
    expect(text).toContain('warning  unverified-requirement  FR-2');
    expect(text).toContain('→ Write test cases with relatedRequirements: ["FR-2"]');
  });

  it('validate --fail-on warning exits 1 when there are warnings', async () => {
    const c = capture();
    expect(await runCli(['validate', '--folder', 'p', '--fail-on', 'warning'], c.io, loader(state))).toBe(1);
  });

  it('validate exits 1 on errors and prints "clean" when there is nothing', async () => {
    const broken = { ...state, epics: [{ ...state.epics![0], status: 'draft' }] } as BmadArtifacts;
    expect(await runCli(['validate', '--folder', 'p'], capture().io, loader(broken))).toBe(1);

    const clean = { ...state, testCases: [...state.testCases!, { id: 'TC-2', title: 'Refund', status: 'passed', relatedRequirements: ['FR-2'] }] } as BmadArtifacts;
    const c = capture();
    expect(await runCli(['validate', '--folder', 'p'], c.io, loader(clean))).toBe(0);
    expect(c.out.join('')).toContain('clean');
  });

  it('validate --json prints the machine-readable report', async () => {
    const c = capture();
    await runCli(['validate', '--folder', 'p', '--json'], c.io, loader(state));
    expect(JSON.parse(c.out.join(''))).toMatchObject({ ok: true, counts: { error: 0, warning: 1 } });
  });

  it('query next-up prints rank, role, gap, id and title, and filters by --role', async () => {
    const c = capture();
    expect(await runCli(['query', 'next-up', '--folder', 'p'], c.io, loader(state))).toBe(0);
    const text = c.out.join('');
    expect(text).toMatch(/^rank\s+role\s+gap\s+id\s+title/m);
    expect(text).toMatch(/7\s+tester\s+design the tests\s+FR-2\s+Refund/);
    const t = capture();
    await runCli(['query', 'next-up', '--role', 'tester', '--folder', 'p'], t.io, loader(state));
    expect(t.out.join('')).toContain('(1 row)');
  });

  it('query prints a table of rows', async () => {
    const c = capture();
    expect(await runCli(['query', 'unverified-requirements', '--folder', 'p'], c.io, loader(state))).toBe(0);
    expect(c.out.join('')).toMatch(/FR-2\s+Refund/);
    expect(c.out.join('')).toContain('(1 row)');
  });

  it('trace prints upstream/downstream rows, and exits 1 for an unknown id', async () => {
    const c = capture();
    expect(await runCli(['trace', 'TC-1', '--folder', 'p'], c.io, loader(state))).toBe(0);
    expect(c.out.join('')).toMatch(/upstream\s+FR-1\s+requirement/);
    expect(await runCli(['trace', 'NOPE', '--folder', 'p'], capture().io, loader(state))).toBe(1);
  });

  it('matrix prints Markdown by default, CSV or JSON on request, and exits 2 on a bad format', async () => {
    const md = capture();
    expect(await runCli(['matrix', '--folder', 'p'], md.io, loader(state))).toBe(0);
    expect(md.out.join('')).toContain('# Traceability matrix');
    const csv = capture();
    await runCli(['matrix', '--folder', 'p', '--format', 'csv'], csv.io, loader(state));
    expect(csv.out.join('')).toMatch(/^Requirement,Title,/);
    const json = capture();
    await runCli(['matrix', '--folder', 'p', '--format', 'json'], json.io, loader(state));
    expect(JSON.parse(json.out.join('')).map((r: { id: string }) => r.id)).toContain('FR-1');
    expect(await runCli(['matrix', '--folder', 'p', '--format', 'xml'], capture().io, loader(state))).toBe(2);
  });

  it('exits 2 with usage on a bad command or a load failure', async () => {
    const c = capture();
    expect(await runCli(['frobnicate'], c.io, loader(state))).toBe(2);
    expect(c.err.join('')).toContain('Usage: aac');
    const failing = async () => { throw new Error('boom'); };
    const d = capture();
    expect(await runCli(['validate', '--folder', 'p'], d.io, failing)).toBe(2);
    expect(d.err.join('')).toContain('boom');
  });
});

describe('runCli project config', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-cli-config-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('uses rule severities from .vscode/settings.json and checks listed files against the project folder', async () => {
    fs.mkdirSync(path.join(dir, '.vscode'));
    fs.writeFileSync(path.join(dir, '.vscode', 'settings.json'), JSON.stringify({
      'agileagentcanvas.validation.rules': { 'unverified-requirement': 'error', 'no-such-rule': 'off' },
    }));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'order.ts'), '');
    const epic = state.epics![0];
    const withFiles = {
      ...state,
      epics: [{ ...epic, stories: [{ ...epic.stories[0], devAgentRecord: { filesModified: ['src/order.ts', 'src/gone.ts'] } }] }],
    } as BmadArtifacts;
    const c = capture();
    const code = await runCli(['validate', '--folder', path.join(dir, '.agileagentcanvas-context')], c.io, loader(withFiles));
    expect(code).toBe(1);
    const text = c.out.join('');
    expect(text).toContain('error    unverified-requirement  FR-2');
    expect(text).toContain('missing-code-file  S-1.1  Lists src/gone.ts as changed');
    expect(text).not.toContain('src/order.ts as changed');
    expect(c.err.join('')).toContain('ignoring agileagentcanvas.validation.rules entries: no-such-rule');
  });
});

describe('findWorkspaceRoot', () => {
  it('finds the workspace above a nested artifacts folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-root-'));
    try {
      fs.mkdirSync(path.join(dir, '.vscode'));
      fs.writeFileSync(path.join(dir, '.vscode', 'settings.json'), '{}');
      fs.mkdirSync(path.join(dir, 'docs', 'aac'), { recursive: true });
      expect(findWorkspaceRoot(path.join(dir, 'docs', 'aac'))).toBe(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('applyProjectConfig', () => {
  it('prefers the severities the hook launcher passes (VS Code user + workspace settings)', () => {
    const c = capture();
    applyProjectConfig(path.join(os.tmpdir(), 'no-such-project', '.ctx'), c.io, { AAC_VALIDATION_RULES: '{"failing-test-case":"error"}' });
    expect(getValidationConfig().rules).toEqual({ 'failing-test-case': 'error' });
    applyProjectConfig(path.join(os.tmpdir(), 'no-such-project', '.ctx'), c.io, { AAC_VALIDATION_RULES: 'not json' });
    expect(c.err.join('')).toContain('AAC_VALIDATION_RULES: not valid JSON');
    setValidationConfig({});
  });
});

describe('runCli --results', () => {
  it('counts JUnit results for the run: a passing report clears unproven, a failing one flags the test', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-results-'));
    try {
      fs.writeFileSync(path.join(dir, 'pass.xml'), '<testsuite><testcase name="TC-1 orders"/></testsuite>');
      fs.writeFileSync(path.join(dir, 'fail.xml'), '<testsuite><testcase name="TC-1 orders"><failure/></testcase></testsuite>');
      const draft = { ...state, testCases: [{ ...state.testCases![0], status: 'draft' }] } as BmadArtifacts;
      const run = async (file: string) => {
        const c = capture();
        await runCli(['validate', '--folder', path.join(dir, '.ctx'), '--results', file, '--json'], c.io, loader(draft), dir);
        return { report: JSON.parse(c.out.join('')) as { findings: { ruleId: string; artifactId: string }[] }, err: c.err.join('') };
      };
      const before = await run('');
      expect(before.report.findings.map(f => f.ruleId)).toContain('unproven-requirement');
      const passed = await run('pass.xml');
      expect(passed.report.findings.map(f => f.ruleId)).not.toContain('unproven-requirement');
      expect(passed.err).toContain('1 test results → 1 test cases updated');
      const failed = await run('fail.xml');
      expect(failed.report.findings.map(f => `${f.ruleId} ${f.artifactId}`)).toContain('failing-test-case TC-1');
      const c = capture();
      expect(await runCli(['validate', '--folder', path.join(dir, '.ctx'), '--results', 'missing.xml'], c.io, loader(draft), dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runCli --format', () => {
  it('prints GitHub annotations on the line where the artifact is written, relative to the working directory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-format-'));
    try {
      const folder = path.join(dir, '.ctx');
      fs.mkdirSync(path.join(folder, 'planning'), { recursive: true });
      fs.writeFileSync(path.join(folder, 'planning', 'reqs.json'), '{\n  "items": [\n    { "id": "FR-2", "title": "Refund" }\n  ]\n}\n');
      const c = capture();
      const code = await runCli(['validate', '--folder', folder, '--format', 'github'], c.io, loader(state), dir);
      expect(code).toBe(0);
      expect(c.out.join('')).toContain('::warning file=.ctx/planning/reqs.json,line=3,title=unverified-requirement FR-2::');
      const s = capture();
      await runCli(['validate', '--folder', folder, '--format', 'sarif'], s.io, loader(state), dir);
      expect(JSON.parse(s.out.join('')).runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe('.ctx/planning/reqs.json');
      const bad = capture();
      expect(await runCli(['validate', '--folder', folder, '--format', 'xml'], bad.io, loader(state), dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('aac validate with a broken artifact file', () => {
  it('reports a file that is not valid JSON as an error instead of passing as clean', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-broken-'));
    try {
      const folder = path.join(dir, '.ctx');
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, 'prd.json'), '{ broken');
      fs.writeFileSync(path.join(folder, 'scheduler-state.json'), 'not json either'); // the board's own state: not checked
      const c = capture();
      const empty = { requirements: { functional: [], nonFunctional: [], additional: [] }, epics: [] } as unknown as BmadArtifacts;
      expect(await runCli(['validate', '--folder', folder], c.io, loader(empty), dir)).toBe(1);
      expect(c.out.join('')).toContain('unreadable-file  .ctx/prd.json');
      expect(c.out.join('')).not.toContain('scheduler-state');
      expect(await runCli(['validate', '--folder', folder, '--fail-on', 'never'], capture().io, loader(empty), dir)).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
