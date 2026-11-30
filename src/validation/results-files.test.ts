// ─── Unit tests: writing test results into the artifact files ───────────────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { patchTestCaseFiles } from './results-files';
import { runCli } from '../cli/aac-cli';
import type { BmadArtifacts } from '../types';

const doc = (testCases: unknown[]) => JSON.stringify({ metadata: { schemaVersion: '1' }, content: { testCases } }, null, 2).replace(/\n/g, '\r\n') + '\r\n';
const AT = '2026-11-30T12:00:00.000Z';

describe('patchTestCaseFiles', () => {
  it('records status, run time and run history on matched test cases, keeping the file layout', () => {
    const file = { path: 'testing/test-cases.json', text: doc([{ id: 'TC-1', title: 'A', status: 'draft' }, { id: 'TC-2', title: 'B', status: 'pass' }]) };
    const out = patchTestCaseFiles([file], new Map([['TC-1', 'failed' as const]]), new Map(), AT);
    expect(out.updated).toEqual(['TC-1']);
    expect(out.files).toHaveLength(1);
    const text = out.files[0].text;
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text).not.toMatch(/[^\r]\n/);
    const [tc1, tc2] = JSON.parse(text).content.testCases;
    expect(tc1).toEqual({ id: 'TC-1', title: 'A', status: 'failed', lastRunAt: AT, runHistory: [{ status: 'failed', at: AT }] });
    expect(tc2).toEqual({ id: 'TC-2', title: 'B', status: 'pass' });
  });

  it('records test files, and leaves files without a matched test case (or not JSON) alone', () => {
    const files = [
      { path: 'a.json', text: doc([{ id: 'TC-1', title: 'A', status: 'draft' }]) },
      { path: 'b.json', text: doc([{ id: 'TC-9', title: 'Z', status: 'draft' }]) },
      { path: 'c.json', text: '{ broken' },
    ];
    const out = patchTestCaseFiles(files, new Map([['TC-1', 'passed' as const]]), new Map([['TC-1', ['src/a.test.ts']]]), AT, '/repo');
    expect(out.files.map(f => f.path)).toEqual(['a.json']);
    expect(JSON.parse(out.files[0].text).content.testCases[0].automatedIn).toEqual(['src/a.test.ts']);
  });
});

describe('aac import-results', () => {
  it('writes the run into the test-case file, and asks for reports when none are named', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-import-'));
    try {
      const folder = path.join(dir, '.ctx');
      fs.mkdirSync(path.join(folder, 'testing'), { recursive: true });
      const file = path.join(folder, 'testing', 'test-cases.json');
      fs.writeFileSync(file, doc([{ id: 'TC-1', title: 'Order', status: 'draft' }]));
      fs.writeFileSync(path.join(dir, 'junit.xml'), '<testsuite><testcase name="TC-1 orders"/></testsuite>');
      const state = { testCases: [{ id: 'TC-1', title: 'Order', status: 'draft' }] } as unknown as BmadArtifacts;
      const out: string[] = [];
      const io = { stdout: (s: string) => out.push(s), stderr: (s: string) => out.push(s) };
      expect(await runCli(['import-results', 'junit.xml', '--folder', folder], io, async () => state, dir)).toBe(0);
      expect(out.join('')).toContain('1 test cases updated (1 passed, 0 failed); 1 file written');
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).content.testCases[0]).toMatchObject({ status: 'passed', runHistory: [{ status: 'passed' }] });
      expect(await runCli(['import-results', '--folder', folder], io, async () => state, dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
