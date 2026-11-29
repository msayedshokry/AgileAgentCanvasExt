// ─── New goal → proposed stories ─────────────────────────────────────────────
// The board's New goal (without a lead agent) is split into 2-5 stories by the
// board's agent through askBoardModel. The answer is one JSON object, as every
// CLI is told to write; a bare array is accepted too.

import { extractJson } from '../lib/json-extract';
import type { ProposedStory } from './goal-decomposer';

/**
 * How long the board's agent may take to split a goal. It usually answers in
 * well under a minute, but a CLI busy with other runs took over 3 minutes live.
 */
export const GOAL_SPLIT_TIMEOUT_MS = 10 * 60_000;

/** At most this many stories come from one goal. */
export const MAX_GOAL_STORIES = 5;

export function goalSplitPrompt(goal: string): string {
  return [
    'Break this high-level goal into 2-5 concrete, actionable user stories. If the goal fits in a single story, return one.',
    'Answer with ONLY a JSON object, no explanation or code fences:',
    '{"stories": [{"title": "short title", "description": "what to build and how we know it is done", "priority": "high|medium|low"}]}',
    '',
    `Goal: ${goal}`,
  ].join('\n');
}

/** The proposed stories in an answer; empty when it holds none. */
export function parseProposedStories(answer: string, now = Date.now()): ProposedStory[] {
  const list = storyList(answer);
  return list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && typeof (s as { title?: unknown }).title === 'string')
    .slice(0, MAX_GOAL_STORIES)
    .map((s, i) => ({
      id: typeof s.id === 'string' && s.id ? s.id : `proposed-${now}-${i + 1}`,
      title: String(s.title).trim().slice(0, 120) || `Story ${i + 1}`,
      description: typeof s.description === 'string' ? s.description : undefined,
      priority: typeof s.priority === 'string' ? s.priority : undefined,
    }));
}

function storyList(answer: string): unknown[] {
  const parsed = extractJson(answer);
  if (parsed.ok) {
    if (Array.isArray(parsed.data)) return parsed.data;
    const stories = (parsed.data as { stories?: unknown }).stories;
    return Array.isArray(stories) ? stories : [];
  }
  // Older models answer with a bare array inside some text.
  const match = answer.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const list: unknown = JSON.parse(match[0]);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
