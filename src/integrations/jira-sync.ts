// ─── Jira status ↔ stories ──────────────────────────────────────────────────
// Pull Jira Status compares each linked story's status with its issue's
// status in Jira (mapped as the importer maps it) and lists the ones that
// differ, for the user to pick. Link to Jira Issue lists the project's issues
// not yet linked. Pure; the commands are in jira-results-command.ts.

import type { ProjectIndex } from '../validation/project-index';
import { jiraKeyOf } from './jira-results';
import { knownJiraStatus, sameStage } from './jira-id';

export interface StatusUpdate {
  storyId: string;
  key: string;
  title: string;
  from: string;
  to: string;
  /** Jira's own wording, e.g. "In Review". */
  jira: string;
}

/** Stories linked to Jira issues, with their keys. */
export function linkedStories(index: ProjectIndex): Array<{ storyId: string; key: string; title: string; status: string }> {
  return [...index.stories].flatMap(([storyId, { story }]) => {
    const key = jiraKeyOf(storyId, story as { jiraKey?: unknown });
    return key ? [{ storyId, key, title: String(story.title ?? ''), status: String(story.status ?? '') }] : [];
  });
}

export function statusUpdates(index: ProjectIndex, jiraStatus: ReadonlyMap<string, string>): StatusUpdate[] {
  return linkedStories(index).flatMap(s => {
    const jira = jiraStatus.get(s.key);
    if (jira === undefined) return [];
    const to = knownJiraStatus(jira);
    return to && !sameStage(to, s.status) ? [{ storyId: s.storyId, key: s.key, title: s.title, from: s.status || 'none', to, jira }] : [];
  });
}

/** Issues no story links to yet (by key), for Link to Jira Issue. */
export function unlinkedIssues<T extends { key: string }>(index: ProjectIndex, issues: readonly T[]): T[] {
  const linked = new Set(linkedStories(index).map(s => s.key));
  return issues.filter(i => !linked.has(i.key));
}
