// ─── Results for Jira ───────────────────────────────────────────────────────
// What "Post Results to Jira" writes on a story's Jira issue: its test cases
// with their latest results, its Definition of Done, and what it traces to.
// Pure (project index in, comment out); posting is jira-results-command.ts.
// A story is linked to an issue by an id imported from Jira ("JIRA:PROJ-7")
// or a `jiraKey` field ("PROJ-7").

import type { ProjectIndex } from '../validation/project-index';
import { stringList, testFailed, testPassed, testQuarantined } from '../validation/project-index';
import { traceElement } from '../validation/queries';
import { JIRA_ID_PREFIX } from './jira-id';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

/** The Jira issue key of a story, or undefined when it has none. */
export function jiraKeyOf(storyId: string, story: { jiraKey?: unknown }): string | undefined {
  const fromId = storyId.startsWith(JIRA_ID_PREFIX) ? storyId.slice(JIRA_ID_PREFIX.length) : undefined;
  const key = typeof story.jiraKey === 'string' ? story.jiraKey.trim() : fromId;
  return key && KEY.test(key) ? key : undefined;
}

export interface StoryReport {
  storyId: string;
  key: string;
  title: string;
  /** "TC-1 Order two: passed (2026-11-30)" */
  tests: string[];
  /** "2 of 3 required confirmed; missing: Reviewed" or undefined without a Definition of Done. */
  dod?: string;
  requirements: string[];
}

function testLine(index: ProjectIndex, id: string): string {
  const tc = index.testCases.get(id);
  if (!tc) return id;
  const state = testQuarantined(tc) ? 'quarantined' : testPassed(tc) ? 'passed' : testFailed(tc) ? 'failed' : String(tc.status ?? 'no result');
  const ran = typeof tc.lastRunAt === 'string' ? ` (${tc.lastRunAt.slice(0, 10)})` : '';
  return `${id} ${String(tc.title ?? '').trim()}: ${state}${ran}`.replace(/\s+:/, ':');
}

export function storyReports(index: ProjectIndex): StoryReport[] {
  const out: StoryReport[] = [];
  for (const [storyId, { story }] of index.stories) {
    const key = jiraKeyOf(storyId, story as { jiraKey?: unknown });
    if (!key) continue;
    const rows = traceElement(index, storyId) ?? [];
    const confirmed = new Set(stringList((story as { dodConfirmed?: unknown }).dodConfirmed));
    const required = [...index.requiredDod];
    const missing = required.filter(([id]) => !confirmed.has(id)).map(([, text]) => text);
    out.push({
      storyId, key, title: String(story.title ?? ''),
      tests: [...new Set(rows.filter(r => r.type === 'test-case').map(r => r.id))].map(id => testLine(index, id)),
      ...(required.length ? { dod: `${required.length - missing.length} of ${required.length} required confirmed${missing.length ? `; missing: ${missing.join(', ')}` : ''}` } : {}),
      requirements: rows.filter(r => r.type === 'requirement').map(r => r.id),
    });
  }
  return out;
}

type Adf = Record<string, unknown>;
/** Test cases listed in one comment; at ~100 characters each this stays well under Jira's limit. */
const MAX_TEST_LINES = 200;
const text = (t: string): Adf => ({ type: 'text', text: t });
const para = (t: string, bold = false): Adf => ({ type: 'paragraph', content: [bold ? { ...text(t), marks: [{ type: 'strong' }] } : text(t)] });
const bullets = (items: readonly string[]): Adf => ({
  type: 'bulletList', content: items.map(i => ({ type: 'listItem', content: [para(i)] })),
});

/** The comment, in Atlassian Document Format. */
export function reportComment(r: StoryReport, date: string): Adf {
  const content: Adf[] = [para(`Agile Agent Canvas results for ${r.storyId}, ${date}`, true)];
  content.push(para(r.tests.length ? 'Test cases:' : 'Test cases: none linked.'));
  if (r.tests.length) {
    // Jira Cloud refuses comments over 32,767 characters: list the first ones, count the rest.
    content.push(bullets(r.tests.slice(0, MAX_TEST_LINES)));
    if (r.tests.length > MAX_TEST_LINES) content.push(para(`…and ${r.tests.length - MAX_TEST_LINES} more test cases.`));
  }
  if (r.dod) content.push(para(`Definition of Done: ${r.dod}.`));
  if (r.requirements.length) content.push(para(`Traces to: ${r.requirements.join(', ')}.`));
  return { type: 'doc', version: 1, content };
}
