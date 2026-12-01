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
    // Whole words: "Inactive" is not active, "Renewal" is not new, "Reopened" still is open.
    const has = (re: RegExp) => re.test(s);
    if (has(/\bin progress\b|\bprogress\b|\bactive\b|\bstarted\b|\bdoing\b/)) { return 'in-progress'; }
    if (has(/\breview\b|\btesting\b|\bqa\b|\bin test\b/)) { return 'in-review'; }
    if (has(/\bblocked\b|\bimpediment\b|\bon hold\b/)) { return 'blocked'; }
    if (has(/\bready\b/) || s === 'selected for development') { return 'ready'; }
    if (has(/\bbacklog\b|\b(re)?open(ed)?\b|\bnew\b|\bto ?do\b/)) { return 'backlog'; }
    return 'draft';
}

/**
 * The Jira site to call, from what the user typed. Jira Cloud's API lives at the
 * site root, so a URL copied from a board or issue page keeps only its origin;
 * a self-hosted Jira keeps its context path (e.g. /jira).
 */
export function jiraBaseUrl(input: string): string {
  const raw = input.trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.hostname.endsWith('.atlassian.net')) return url.origin;
    return (url.origin + url.pathname).replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}
