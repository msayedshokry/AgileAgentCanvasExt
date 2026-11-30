// ─── What an edit would affect, before it is saved ──────────────────────────
// Editing the text of a requirement or story (or a story's acceptance
// criteria) outdates its sign-off and makes passing tests and done stories
// that were checked against it suspect. The canvas and card page ask before
// saving such an edit. The edit is applied to a copy of the project and the
// text hashes (suspect-links.ts, sign-off.ts) compared before and after, so
// "affected" means exactly what validation would report afterwards. Pure.

import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { changedTargets, currentHash, readVerifiedAgainst } from './suspect-links';
import { readSignOffs, signOffHash } from './sign-off';
import type { SignOff } from './sign-off';

export interface ChangeImpact {
  /** The sign-off this edit would outdate. */
  signOff?: SignOff;
  /** Test cases and stories that would become suspect. */
  suspects: string[];
}

type Loose = Record<string, unknown>;

/** Webview updates carry some fields under `metadata`; the artifact has them on top. */
function flatten(updates: unknown): Loose {
  const u = (updates && typeof updates === 'object' ? updates : {}) as Loose;
  const { metadata, ...top } = u;
  return { ...(metadata && typeof metadata === 'object' ? metadata as Loose : {}), ...top };
}

/** The project with the edit applied (a copy); null when the artifact isn't a requirement or story. */
function withEdit(state: Readonly<BmadArtifacts>, type: string, id: string, updates: Loose): BmadArtifacts | null {
  const reqLists = Object.values((state.requirements ?? {}) as Record<string, unknown>).filter(Array.isArray) as Loose[][];
  const isReq = reqLists.some(list => list.some(r => r?.id === id));
  const isStory = type === 'story' && (state.epics ?? []).some(e => (e.stories ?? []).some(s => s.id === id));
  if (!isReq && !isStory) return null; // epics, test cases, other types: nothing to clone
  const copy = JSON.parse(JSON.stringify(state)) as BmadArtifacts & { requirements?: Record<string, Loose[]> };
  if (isReq) {
    for (const list of Object.values(copy.requirements ?? {})) {
      const at = Array.isArray(list) ? list.findIndex(r => r?.id === id) : -1;
      if (at >= 0) { list[at] = { ...list[at], ...updates }; return copy; }
    }
    return null;
  }
  if (type === 'story') {
    for (const epic of copy.epics ?? []) {
      const at = (epic.stories ?? []).findIndex(s => s.id === id);
      if (at >= 0) { epic.stories![at] = { ...epic.stories![at], ...updates } as typeof epic.stories[number]; return copy; }
    }
  }
  return null;
}

/** Text fields whose change can matter; an edit touching none of them is not checked. */
const TEXT_FIELDS = new Set(['title', 'description', 'rationale', 'metrics', 'userStory', 'acceptanceCriteria']);

export function changeImpact(state: Readonly<BmadArtifacts>, type: string, id: string, updates: unknown): ChangeImpact | null {
  const flat = flatten(updates);
  if (!Object.keys(flat).some(k => TEXT_FIELDS.has(k))) return null;
  const after = withEdit(state, type, id, flat);
  if (!after) return null;
  const before = buildProjectIndex(state);
  const next = buildProjectIndex(after);

  // A sign-off that is current now but would not be after the edit.
  const raw = before.requirements.get(id)?.data ?? before.stories.get(id)?.story;
  const last = readSignOffs((raw as { signOffs?: unknown } | undefined)?.signOffs).at(-1);
  const signOff = last && last.hash === signOffHash(before, id) && signOffHash(next, id) !== last.hash ? last : undefined;

  // Tests and stories whose recorded hashes match now but not after the edit.
  const suspects: string[] = [];
  const check = (artifactId: string, recorded: unknown) => {
    const keys = Object.keys(readVerifiedAgainst(recorded));
    const nowChanged = new Set(changedTargets(before, recorded));
    if (keys.some(k => !nowChanged.has(k) && currentHash(before, k) !== currentHash(next, k))) suspects.push(artifactId);
  };
  for (const tc of before.testCases.values()) check(tc.id, (tc as { verifiedAgainst?: unknown }).verifiedAgainst);
  for (const [storyId, { story }] of before.stories) check(storyId, (story as { verifiedAgainst?: unknown }).verifiedAgainst);

  return signOff || suspects.length ? { ...(signOff ? { signOff } : {}), suspects } : null;
}

/** The question asked before saving. */
export function describeImpact(id: string, impact: ChangeImpact): { message: string; detail: string } {
  const parts: string[] = [];
  if (impact.signOff) parts.push(`outdate ${id}'s sign-off by ${impact.signOff.by} (${impact.signOff.at.slice(0, 10)})`);
  if (impact.suspects.length) {
    const shown = impact.suspects.slice(0, 8).join(', ');
    parts.push(`make ${impact.suspects.length} checked item${impact.suspects.length === 1 ? '' : 's'} suspect: ${shown}${impact.suspects.length > 8 ? ', …' : ''}`);
  }
  return {
    message: `This change to ${id} will ${parts.join(' and ')}.`,
    detail: 'They were checked against the current text. After saving, each shows a warning until someone confirms it still fits (or signs off again).',
  };
}
