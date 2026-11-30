import type { Epic } from '../types';

// Prefix of artifact ids imported from Jira ("JIRA:PROJ-7"). Kept apart from the
// importer so pure code can use it without loading VS Code.
export const JIRA_ID_PREFIX = 'JIRA:';

/** A Jira status name → the artifact status it means. */
export function mapStatus(jiraStatus: string): Epic['status'] {
    const s = jiraStatus.toLowerCase();
    if (s === 'done' || s === 'closed' || s === 'resolved') { return 'done'; }
    if (s.includes('progress') || s.includes('active') || s.includes('started')) { return 'in-progress'; }
    if (s.includes('review') || s.includes('testing') || s.includes('qa')) { return 'in-review'; }
    if (s.includes('blocked') || s.includes('impediment')) { return 'blocked'; }
    if (s.includes('ready')) { return 'ready'; }
    if (s.includes('backlog') || s.includes('open') || s.includes('new') || s.includes('todo')) { return 'backlog'; }
    return 'draft';
}
