import { describe, it, expect } from 'vitest';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from '../validation/project-index';
import { linkedStories, statusUpdates, unlinkedIssues } from './jira-sync';
import { mapStatus } from './jira-id';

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
  });

  it('offers issues no story links to yet', () => {
    expect(unlinkedIssues(index, [{ key: 'PROJ-7' }, { key: 'PROJ-9' }]).map(i => i.key)).toEqual(['PROJ-9']);
  });
});
