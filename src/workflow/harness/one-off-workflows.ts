// ─── Runs outside a card: their workflow ids ─────────────────────────────────
// Plans, Build with AI and the other one-answer features are recorded in run
// history under these ids. Pure, so views and totals can tell them from card
// runs without loading the recording side.

export const PLAN_WORKFLOW = 'visual-plan';
export const DRAFT_WORKFLOW = 'build-with-ai';
export const GRAPHIFY_WORKFLOW = 'graphify';
export const CONVERT_WORKFLOW = 'convert-to-json';
export const GOAL_WORKFLOW = 'goal-split';
export const STORY_FIELDS_WORKFLOW = 'story-fields';
/** A chat turn (@agileagentcanvas) run on the board's agent CLI. */
export const CHAT_WORKFLOW = 'chat';
/** Turn This Repo into a Board: epics and stories drafted from a repo digest. */
export const REPO_BOARD_WORKFLOW = 'repo-to-board';

/** Every kind of run outside a card. */
export type OneOffWorkflow = typeof PLAN_WORKFLOW | typeof DRAFT_WORKFLOW | typeof GRAPHIFY_WORKFLOW | typeof CONVERT_WORKFLOW
  | typeof GOAL_WORKFLOW | typeof STORY_FIELDS_WORKFLOW | typeof CHAT_WORKFLOW | typeof REPO_BOARD_WORKFLOW;

const ONE_OFF: ReadonlySet<string> = new Set<OneOffWorkflow>([
  PLAN_WORKFLOW, DRAFT_WORKFLOW, GRAPHIFY_WORKFLOW, CONVERT_WORKFLOW, GOAL_WORKFLOW, STORY_FIELDS_WORKFLOW, CHAT_WORKFLOW, REPO_BOARD_WORKFLOW,
]);

/** True for a run outside a card (its artifactId is no card). */
export function isOneOffWorkflow(workflowId: string): boolean {
  return ONE_OFF.has(workflowId);
}
