// ─── Unit tests: board → Jira status sync ───────────────────────────────────

import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({ workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) }, window: {} }));

import type { BmadArtifacts } from '../types';
import { jiraStatuses, pickTransition, statusChanges, syncIssueStatus } from './jira-status-sync';

const MAP = { backlog: 'To Do', 'in-progress': 'In Progress', review: 'In Review', done: 'Done' };
const TRANSITIONS = [
  { id: '11', name: 'Start', to: 'In Progress' },
  { id: '31', name: 'Finish', to: 'Done' },
];

function fakeClient(current: string, transitions = TRANSITIONS) {
  return {
    getIssueStatus: vi.fn(async () => current),
    getTransitions: vi.fn(async () => transitions),
    transitionIssue: vi.fn(async () => undefined),
  };
}

describe('jiraStatuses / statusChanges', () => {
  const state = (storyStatus: string) => ({
    epics: [{ id: 'JIRA:P-1', status: 'in-progress', stories: [{ id: 'JIRA:P-2', status: storyStatus }, { id: 'S-1.1', status: 'done' }] }],
  }) as unknown as BmadArtifacts;

  it('tracks only artifacts fetched from Jira', () => {
    expect([...jiraStatuses(state('backlog'))]).toEqual([['JIRA:P-1', 'in-progress'], ['JIRA:P-2', 'backlog']]);
  });

  it('reports a changed status with its issue key, and nothing for newly fetched issues', () => {
    expect(statusChanges(jiraStatuses(state('backlog')), jiraStatuses(state('done')))).toEqual([{ artifactId: 'JIRA:P-2', key: 'P-2', to: 'done' }]);
    expect(statusChanges(new Map(), jiraStatuses(state('done')))).toEqual([]);
  });
});

describe('pickTransition', () => {
  it('matches the destination status first, then the transition name, ignoring case', () => {
    expect(pickTransition(TRANSITIONS, 'done')?.id).toBe('31');
    expect(pickTransition([{ id: '5', name: 'In Review', to: 'Code Review' }], 'in review')?.id).toBe('5');
    expect(pickTransition(TRANSITIONS, 'Blocked')).toBeUndefined();
  });
});

describe('syncIssueStatus', () => {
  it('moves the issue along the transition to the mapped status', async () => {
    const client = fakeClient('In Progress');
    expect(await syncIssueStatus(client, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'done' }, MAP)).toBe('moved');
    expect(client.transitionIssue).toHaveBeenCalledWith('P-2', '31');
  });

  it('leaves an issue alone when Jira already matches the board (no echo after a fetch)', async () => {
    const exact = fakeClient('Done');
    expect(await syncIssueStatus(exact, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'done' }, MAP)).toBe('already');
    const equivalent = fakeClient('Closed');
    expect(await syncIssueStatus(equivalent, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'done' }, MAP)).toBe('already');
    const review = fakeClient('QA');
    expect(await syncIssueStatus(review, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'review' }, MAP)).toBe('already');
    expect(exact.transitionIssue).not.toHaveBeenCalled();
  });

  it('skips board statuses the map leaves out, and reports a missing transition', async () => {
    const client = fakeClient('To Do', [{ id: '11', name: 'Start', to: 'In Progress' }]);
    expect(await syncIssueStatus(client, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'blocked' }, MAP)).toBe('unmapped');
    expect(client.getIssueStatus).not.toHaveBeenCalled();
    expect(await syncIssueStatus(client, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'done' }, MAP)).toBe('no-transition');
    expect(client.transitionIssue).not.toHaveBeenCalled();
  });

  it('maps a board status by its equivalent name ("in-review" uses the "review" entry)', async () => {
    const client = fakeClient('In Progress', [{ id: '21', name: 'Review', to: 'In Review' }]);
    expect(await syncIssueStatus(client, { artifactId: 'JIRA:P-2', key: 'P-2', to: 'in-review' }, MAP)).toBe('moved');
  });
});
