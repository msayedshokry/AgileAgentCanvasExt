// ─── GitHub Issues ⇄ board sync ──────────────────────────────────────────────
// Two-way, explicit sync through the GitHub CLI (`gh`), so it uses the
// user's own GitHub sign-in and never stores a token:
//   import  open issues without a story → new ready-for-dev stories
//   push    story done → close its issue with a comment;
//           story reopened → reopen the issue
//   pull    issue closed on GitHub while its story isn't done → story done
// Decisions are computed by planIssueSync() (pure) so they are tested.

export interface GhIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly state: 'OPEN' | 'CLOSED';
  readonly url: string;
  readonly labels: string[];
}

export interface LinkedStory {
  readonly id: string;
  readonly status: string;
  readonly issueNumber?: number;
  /** Worked on: moved past Ready for Dev, or an agent left notes or a record on it. */
  readonly touched?: boolean;
  /** What you can edit by hand (title and notes), to tell an edited copy from a plain one. */
  readonly content?: string;
}

export interface DuplicateImports {
  /** Extra copies nobody worked on or edited: safe to delete. */
  readonly remove: readonly { readonly id: string; readonly issueNumber: number; readonly keep: string }[];
  /** Issues with extra copies that were worked on or edited, left for you to merge. */
  readonly worked: readonly number[];
}

/**
 * Stories imported more than once for the same issue (older syncs didn't
 * recognise their own imports). Per issue the first worked-on copy is kept,
 * else the first copy. Another copy can go only when nobody worked on it and
 * its title and notes match the kept copy's; one you edited (or imported
 * after the issue changed on GitHub) stays.
 */
export function duplicateImports(stories: readonly LinkedStory[]): DuplicateImports {
  const byIssue = new Map<number, LinkedStory[]>();
  for (const s of stories) {
    if (s.issueNumber === undefined) continue;
    byIssue.set(s.issueNumber, [...(byIssue.get(s.issueNumber) ?? []), s]);
  }
  const remove: Array<{ id: string; issueNumber: number; keep: string }> = [];
  const worked: number[] = [];
  for (const [issueNumber, copies] of byIssue) {
    if (copies.length < 2) continue;
    const keep = copies.find((s) => s.touched) ?? copies[0];
    for (const s of copies) {
      if (s === keep) continue;
      const plainCopy = !s.touched && s.content === keep.content;
      if (plainCopy) remove.push({ id: s.id, issueNumber, keep: keep.id });
      else if (!worked.includes(issueNumber)) worked.push(issueNumber);
    }
  }
  return { remove, worked };
}

export type SyncAction =
  | { readonly kind: 'import'; readonly issue: GhIssue }
  | { readonly kind: 'close-issue'; readonly issueNumber: number; readonly storyId: string }
  | { readonly kind: 'reopen-issue'; readonly issueNumber: number; readonly storyId: string }
  | { readonly kind: 'mark-story-done'; readonly storyId: string; readonly issueNumber: number };

const DONE = new Set(['done', 'complete', 'completed']);

/** Parse `gh issue list --json number,title,body,state,url,labels`. */
export function parseIssues(json: string): GhIssue[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((i: Record<string, unknown>) => {
    if (typeof i?.number !== 'number' || typeof i.title !== 'string') return [];
    const labels = Array.isArray(i.labels) ? i.labels.map((l: { name?: unknown }) => String(l?.name ?? '')).filter(Boolean) : [];
    return [{
      number: i.number,
      title: i.title,
      body: typeof i.body === 'string' ? i.body : '',
      state: i.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
      url: typeof i.url === 'string' ? i.url : '',
      labels,
    }];
  });
}

/**
 * What to do to bring board and issues in line. `lastSynced` holds the
 * story status seen at the previous sync, so "moved back from done" can be
 * told apart from "never done".
 */
export function planIssueSync(
  issues: readonly GhIssue[],
  stories: readonly LinkedStory[],
  lastSynced: ReadonlyMap<string, string> = new Map(),
): SyncAction[] {
  const actions: SyncAction[] = [];
  const byIssue = new Map(stories.filter((s) => s.issueNumber !== undefined).map((s) => [s.issueNumber!, s]));
  for (const issue of issues) {
    const story = byIssue.get(issue.number);
    if (!story) {
      if (issue.state === 'OPEN') actions.push({ kind: 'import', issue });
      continue;
    }
    const done = DONE.has(story.status);
    const wasDone = DONE.has(lastSynced.get(story.id) ?? '');
    if (done && issue.state === 'OPEN') actions.push({ kind: 'close-issue', issueNumber: issue.number, storyId: story.id });
    else if (!done && issue.state === 'CLOSED' && wasDone) actions.push({ kind: 'reopen-issue', issueNumber: issue.number, storyId: story.id });
    else if (!done && issue.state === 'CLOSED') actions.push({ kind: 'mark-story-done', storyId: story.id, issueNumber: issue.number });
  }
  return actions;
}
