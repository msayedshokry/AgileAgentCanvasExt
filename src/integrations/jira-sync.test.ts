import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from '../validation/project-index';
import { linkedStories, statusUpdates, unlinkedIssues } from './jira-sync';
import { jiraBaseUrl, knownJiraStatus, mapStatus, sameStage } from './jira-id';

const index = buildProjectIndex({
  projectName: 'T', currentStep: 'vision',
  requirements: { functional: [], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', stories: [
    { id: 'JIRA:PROJ-7', title: 'Imported', status: 'in-progress' },
    { id: 'S-2', title: 'Linked', status: 'done', jiraKey: 'PROJ-8' },
    { id: 'S-3', title: 'Not linked', status: 'draft' },
  ] }],
} as unknown as BmadArtifacts);

describe('jira sync', () => {
  it('finds linked stories by imported id or jiraKey', () => {
    expect(linkedStories(index).map(s => `${s.storyId}=${s.key}`)).toEqual(['JIRA:PROJ-7=PROJ-7', 'S-2=PROJ-8']);
  });

  it('lists only stories whose status differs from Jira, mapped like the importer', () => {
    expect(statusUpdates(index, new Map([['PROJ-7', 'Done'], ['PROJ-8', 'Closed']]))).toEqual([
      { storyId: 'JIRA:PROJ-7', key: 'PROJ-7', title: 'Imported', from: 'in-progress', to: 'done', jira: 'Done' },
    ]);
    expect(mapStatus('In Review')).toBe('in-review');
    // Jira's default workflow names.
    expect(mapStatus('To Do')).toBe('backlog');
    // Whole words only: these are not "active" or "new".
    expect(mapStatus('Inactive')).toBe('draft');
    expect(mapStatus('Renewal')).toBe('draft');
    expect(mapStatus('Reopened')).toBe('backlog');
    expect(mapStatus('On Hold')).toBe('blocked');
    expect(mapStatus('Selected for Development')).toBe('ready');
    expect(knownJiraStatus('Selected for Development')).toBe('ready');
  });

  it('offers issues no story links to yet', () => {
    expect(unlinkedIssues(index, [{ key: 'PROJ-7' }, { key: 'PROJ-9' }]).map(i => i.key)).toEqual(['PROJ-9']);
  });
});

describe('jira status vocabulary', () => {
  it('treats same-stage statuses as equal and skips statuses it does not know', () => {
    expect(sameStage('ready-for-dev', 'ready')).toBe(true);
    expect(sameStage('review', 'in-review')).toBe(true);
    expect(knownJiraStatus('To Do')).toBe('backlog');
    expect(knownJiraStatus('Not started')).toBeUndefined();
    expect(knownJiraStatus('Waiting for legal')).toBeUndefined();
    const idx = buildProjectIndex({ epics: [{ id: 'E', title: 'E', stories: [{ id: 'S-1', jiraKey: 'P-1', status: 'ready-for-dev' }, { id: 'S-2', jiraKey: 'P-2', status: 'review' }] }] } as unknown as BmadArtifacts);
    expect(statusUpdates(idx, new Map([['P-1', 'Ready for Dev'], ['P-2', 'In Review']]))).toEqual([]);
  });
});

describe('jiraBaseUrl', () => {
  it('keeps only the site of a Jira Cloud URL copied from a page', () => {
    expect(jiraBaseUrl('https://acme.atlassian.net/jira/software/projects/P/boards/1')).toBe('https://acme.atlassian.net');
    expect(jiraBaseUrl(' acme.atlassian.net/ ')).toBe('https://acme.atlassian.net');
  });

  it('keeps the context path of a self-hosted Jira and drops trailing slashes', () => {
    expect(jiraBaseUrl('https://tools.example.com/jira//')).toBe('https://tools.example.com/jira');
    expect(jiraBaseUrl('')).toBe('');
  });
});
