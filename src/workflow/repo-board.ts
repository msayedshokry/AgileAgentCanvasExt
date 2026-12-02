// ─── Repo → board ────────────────────────────────────────────────────────────
// Turn an existing codebase into a first board without writing a PRD: read a
// small digest of the repo (layout, README, manifest, recent commits, TODOs),
// ask the board's agent for epics and ready stories, and create them.
// The agent answers in a sandboxed folder, so the digest is all it sees.

import * as fs from 'fs';
import * as path from 'path';
import { extractJson } from '../lib/json-extract';
import { createCard, createReadyEpic, type CardStore } from './quick-card';

export const MAX_DIGEST_CHARS = 12_000;
export const MAX_EPICS = 4;
export const MAX_STORIES = 12;
const MAX_ENTRIES_PER_DIR = 30;
const README_LINES = 60;
const MAX_TODOS = 30;
const IGNORED = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'coverage', '.next', 'target', 'vendor', '__pycache__', '.venv', 'venv', '.agileagentcanvas-context']);
const MANIFESTS: ReadonlyArray<readonly [string, number]> = [['pyproject.toml', 40], ['go.mod', 20], ['Cargo.toml', 30], ['pom.xml', 40], ['build.gradle', 30]];
/** Files that mark a folder as a code project (for the first-open offer). */
const CODE_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'Gemfile', 'composer.json', 'src'];

export interface RepoFacts {
  readonly gitLog?: string;
  readonly todos?: string;
}

export interface ProposedEpic {
  readonly title: string;
  readonly stories: ReadonlyArray<{ readonly title: string; readonly userStory?: string; readonly acceptanceCriteria: readonly string[] }>;
}

/** True when the folder holds code (a repo, a manifest or a src folder). */
export function looksLikeCodeRepo(root: string): boolean {
  return CODE_MARKERS.some(m => fs.existsSync(path.join(root, m)));
}

function listDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => !IGNORED.has(e.name) && !(e.name.startsWith('.') && e.isDirectory()))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** Top two levels of the tree, directories first. */
export function repoTree(root: string): string {
  const lines: string[] = [];
  const top = listDir(root);
  for (const entry of top.slice(0, MAX_ENTRIES_PER_DIR)) {
    lines.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
    if (!entry.isDirectory()) continue;
    const children = listDir(path.join(root, entry.name));
    children.slice(0, MAX_ENTRIES_PER_DIR).forEach(c => lines.push(`  ${c.name}${c.isDirectory() ? '/' : ''}`));
    if (children.length > MAX_ENTRIES_PER_DIR) lines.push(`  … ${children.length - MAX_ENTRIES_PER_DIR} more`);
  }
  if (top.length > MAX_ENTRIES_PER_DIR) lines.push(`… ${top.length - MAX_ENTRIES_PER_DIR} more`);
  return lines.join('\n');
}

function head(file: string, lines: number): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, lines).join('\n').trim() || undefined;
  } catch {
    return undefined;
  }
}

function packageSummary(root: string): string | undefined {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
    const keys = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v).join(', ') : '');
    return [
      `name: ${String(pkg.name ?? '')}`,
      pkg.description ? `description: ${String(pkg.description)}` : '',
      `scripts: ${keys(pkg.scripts)}`,
      `dependencies: ${keys(pkg.dependencies)}`,
      `devDependencies: ${keys(pkg.devDependencies)}`,
    ].filter(Boolean).join('\n');
  } catch {
    return undefined;
  }
}

/** A compact, capped text description of the repo for the agent. */
export function repoDigest(root: string, facts: RepoFacts = {}): string {
  const readme = ['README.md', 'readme.md', 'README.rst', 'README.txt', 'README']
    .map(n => head(path.join(root, n), README_LINES)).find(Boolean);
  const sections: Array<[string, string | undefined]> = [
    ['Files (top two levels)', repoTree(root)],
    ['README (start)', readme],
    ['package.json', packageSummary(root)],
    ...MANIFESTS.map(([name, lines]) => [name, head(path.join(root, name), lines)] as [string, string | undefined]),
    ['Recent commits', facts.gitLog?.trim()],
    ['TODO / FIXME comments', facts.todos?.trim().split(/\r?\n/).slice(0, MAX_TODOS).join('\n')],
  ];
  const text = sections.filter(([, body]) => body).map(([title, body]) => `## ${title}\n${body}`).join('\n\n');
  return text.length > MAX_DIGEST_CHARS ? `${text.slice(0, MAX_DIGEST_CHARS)}\n… (cut)` : text;
}

export function repoBoardPrompt(digest: string): string {
  return [
    'You are setting up a work board for an existing codebase. From the repository digest below,',
    `propose the next useful work as at most ${MAX_EPICS} epics and ${MAX_STORIES} stories in total.`,
    'Prefer concrete, small stories a coding agent can finish in one run: open TODO/FIXME items, missing tests,',
    'missing docs, rough edges visible in the layout or README. Do not invent features the digest gives no hint of.',
    'Each story gets 1-3 testable acceptance criteria.',
    'Answer with ONLY a JSON object, no explanation or code fences:',
    '{"epics": [{"title": "short epic title", "stories": [{"title": "short story title", "userStory": "what to build, one sentence", "acceptanceCriteria": ["..."]}]}]}',
    '',
    '# Repository digest',
    digest,
  ].join('\n');
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The JSON object in an answer: fenced or bare, or the outermost {…} inside prose. */
function jsonObjectIn(answer: string): object | null {
  const parsed = extractJson(answer);
  if (parsed.ok) return parsed.data;
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(answer.slice(start, end + 1));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** The epics in an answer, capped; empty when it holds none. */
export function parseRepoBoard(answer: string): ProposedEpic[] {
  const data = jsonObjectIn(answer);
  if (!data) return [];
  const epics = (data as { epics?: unknown }).epics;
  if (!Array.isArray(epics)) return [];
  let budget = MAX_STORIES;
  const out: ProposedEpic[] = [];
  for (const raw of epics.slice(0, MAX_EPICS)) {
    const e = raw as { title?: unknown; stories?: unknown };
    const title = text(e?.title, 120);
    if (!title || !Array.isArray(e.stories)) continue;
    const stories = e.stories
      .map(s => s as { title?: unknown; userStory?: unknown; acceptanceCriteria?: unknown })
      .filter(s => text(s?.title, 120))
      .slice(0, budget)
      .map(s => ({
        title: text(s.title, 120),
        ...(text(s.userStory, 500) ? { userStory: text(s.userStory, 500) } : {}),
        acceptanceCriteria: Array.isArray(s.acceptanceCriteria)
          ? s.acceptanceCriteria.map(c => text(c, 300)).filter(Boolean).slice(0, 5)
          : [],
      }));
    if (!stories.length) continue;
    budget -= stories.length;
    out.push({ title, stories });
    if (budget <= 0) break;
  }
  return out;
}

/** Lines for the confirmation dialog. */
export function previewLines(epics: readonly ProposedEpic[]): string {
  return epics.map(e => `${e.title}\n${e.stories.map(s => `  • ${s.title}`).join('\n')}`).join('\n\n');
}

/**
 * Create the proposed epics and stories (ready for dev); returns the story ids.
 * Each epic is new, even when one of yours has the same title, so drafted
 * stories never land in an epic you wrote.
 */
export async function createBoard(store: CardStore, epics: readonly ProposedEpic[]): Promise<string[]> {
  const ids: string[] = [];
  for (const epic of epics) {
    const epicId = await createReadyEpic(store, epic.title, 'Proposed from a scan of the repository');
    for (const s of epic.stories) {
      ids.push(await createCard(store, { title: s.title, iWant: s.userStory, acceptanceCriteria: s.acceptanceCriteria }, epicId));
    }
  }
  return ids;
}
