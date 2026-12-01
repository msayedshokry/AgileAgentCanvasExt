// ─── Unit tests: results for Jira ───────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from '../validation/project-index';
import { jiraKeyOf, reportComment, storyReports } from './jira-results';
import { JiraClient } from './jira-client';

const state = {
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [
    { id: 'JIRA:PROJ-7', title: 'Place order', status: 'done', requirementRefs: ['FR-1'], dodConfirmed: ['DOD-1'] },
    { id: 'S-2', title: 'Refund', jiraKey: 'PROJ-8', requirementRefs: ['FR-1'] },
    { id: 'S-3', title: 'Not in Jira' },
  ] }],
  testCases: [
    { id: 'TC-1', title: 'Order two', status: 'passed', storyId: 'JIRA:PROJ-7', lastRunAt: '2026-11-30T10:00:00Z' },
    { id: 'TC-2', title: 'Order none', status: 'failed', storyId: 'JIRA:PROJ-7' },
  ],
  definitionOfDone: { items: [{ id: 'DOD-1', item: 'Types check', required: true }, { id: 'DOD-2', item: 'Reviewed', required: true }] },
} as unknown as BmadArtifacts;

describe('jira results', () => {
  it('finds the issue key in an imported id or a jiraKey field, and ignores anything else', () => {
    expect(jiraKeyOf('JIRA:PROJ-7', {})).toBe('PROJ-7');
    expect(jiraKeyOf('S-2', { jiraKey: ' PROJ-8 ' })).toBe('PROJ-8');
    expect(jiraKeyOf('S-3', {})).toBeUndefined();
    expect(jiraKeyOf('S-4', { jiraKey: 'PROJ-8/../x' })).toBeUndefined();
  });

  it("reports each linked story's tests, Definition of Done and requirements", () => {
    const [first, second] = storyReports(buildProjectIndex(state));
    expect(first).toEqual({
      storyId: 'JIRA:PROJ-7', key: 'PROJ-7', title: 'Place order',
      tests: ['TC-1 Order two: passed (2026-11-30)', 'TC-2 Order none: failed'],
      dod: '1 of 2 required confirmed; missing: Reviewed',
      requirements: ['FR-1'],
    });
    expect(second.key).toBe('PROJ-8');
    const doc = reportComment(first, '2026-11-30');
    expect(doc).toMatchObject({ type: 'doc', version: 1 });
    expect(JSON.stringify(doc)).toContain('TC-2 Order none: failed');
    expect(JSON.stringify(doc)).toContain('Definition of Done: 1 of 2 required confirmed; missing: Reviewed.');
  });

  it('keeps a story with many test cases under Jira\'s comment size limit', () => {
    const tests = Array.from({ length: 600 }, (_, i) => `TC-${i} ${'checks a long scenario title '.repeat(4)}: passed (2026-11-30)`);
    const doc = reportComment({ storyId: 'S-1', key: 'P-1', title: 'S', tests, requirements: [] }, '2026-11-30');
    const json = JSON.stringify(doc);
    expect(json).toContain('TC-199 ');
    expect(json).not.toContain('TC-200 ');
    expect(json).toContain('and 400 more test cases');
    const chars = (json.match(/"text":"((?:[^"\\]|\\.)*)"/g) ?? []).join('').length;
    expect(chars).toBeLessThan(32_767);
  });

  it('posts a comment with the ADF body, and refuses a malformed key', async () => {
    const seen: { method?: string; url?: string; body?: string } = {};
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { Object.assign(seen, { method: req.method, url: req.url, body }); res.end('{"id":"10001"}'); });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    try {
      const client = new JiraClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, email: 'e', apiToken: 't' });
      expect(await client.addComment('PROJ-7', { type: 'doc' })).toBe('10001');
      expect(seen).toEqual({ method: 'POST', url: '/rest/api/3/issue/PROJ-7/comment', body: '{"body":{"type":"doc"}}' });
      await expect(client.addComment('PROJ-7/../../x', {})).rejects.toThrow('Not a Jira issue key');
    } finally {
      server.close();
    }
  });
});
