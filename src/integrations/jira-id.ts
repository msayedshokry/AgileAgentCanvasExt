import type { Epic } from '../types';

// Prefix of artifact ids imported from Jira ("JIRA:PROJ-7"). Kept apart from the
// importer so pure code can use it without loading VS Code.
export const JIRA_ID_PREFIX = 'JIRA:';

/** Story statuses that mean the same stage (the board and Jira word them differently). */
const SAME_STAGE: Record<string, string> = {
  'ready-for-dev': 'ready', ready: 'ready',
  review: 'review', 'in-review': 'review',
  done: 'done', complete: 'done', completed: 'done', closed: 'done',
  backlog: 'backlog', todo: 'backlog', 'to-do': 'backlog',
};
export const sameStage = (a: string, b: string) => (SAME_STAGE[a] ?? a) === (SAME_STAGE[b] ?? b);

/** A Jira status the sync understands, or undefined (then nothing is proposed). */
export function knownJiraStatus(jiraStatus: string): string | undefined {
  const s = jiraStatus.trim().toLowerCase();
  if (['done', 'closed', 'resolved', 'complete', 'completed'].includes(s)) return 'done';
  if (/\b(in )?review\b|testing|\bqa\b/.test(s)) return 'in-review';
  if (/in progress|in development|active/.test(s)) return 'in-progress';
  if (/blocked|impediment/.test(s)) return 'blocked';
  if (/^ready|^selected for development$/.test(s)) return 'ready';
  if (/^(to ?do|open|new|backlog)$/.test(s)) return 'backlog';
  return undefined;
}

/** A Jira status name → the artifact status it means. */
export function mapStatus(jiraStatus: string): Epic['status'] {
    const s = jiraStatus.toLowerCase();
    if (s === 'done' || s === 'closed' || s === 'resolved') { return 'done'; }
    if (s.includes('progress') || s.includes('active') || s.includes('started')) { return 'in-progress'; }
    if (s.includes('review') || s.includes('testing') || s.includes('qa')) { return 'in-review'; }
    if (s.includes('blocked') || s.includes('impediment')) { return 'blocked'; }
    if (s.includes('ready') || s === 'selected for development') { return 'ready'; }
    if (s.includes('backlog') || s.includes('open') || s.includes('new') || /\bto ?do\b/.test(s)) { return 'backlog'; }
    return 'draft';
}
