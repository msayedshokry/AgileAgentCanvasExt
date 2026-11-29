// ─── BMAD workflows from the chat, on the board's agent CLI ──────────────────
// A chat command (/prd, /epics, /dev, …) runs its BMAD skill on the board's
// CLI. The skill folder is copied into the output folder first (a sandboxed
// CLI reads only the project), the artifact's schema goes in the prompt, and
// the CLI writes the artifact files itself; the canvas reloads them.

import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';
import { streamChatResponse, type BmadModel } from './ai-provider';
import { listSkills, materializeSkills } from '../workflow/harness/skill-catalog';
import { schemaValidator } from '../state/schema-validator';

export interface HarnessWorkflowRun {
  readonly model: BmadModel;
  readonly task: string;
  /** The artifact the workflow refines; null when it creates one. */
  readonly artifact: { type?: string; id?: string } | null;
  /** The workflow's SKILL.md (or workflow file), when the command has one. */
  readonly workflowPath?: string;
  /** BMAD framework folder (skills, schemas). */
  readonly bmadPath: string;
  /** A follow-up to this workflow (the user answered its question), not a new run. */
  readonly continuing?: boolean;
}

type RememberedWorkflow = Pick<HarnessWorkflowRun, 'artifact' | 'workflowPath' | 'bmadPath'>;

/** The workflow the chat ran last on the board's CLI, so a follow-up can continue it. */
let lastWorkflow: RememberedWorkflow | undefined;

export function lastHarnessWorkflow(): RememberedWorkflow | undefined {
  return lastWorkflow;
}

let awaitingRuns = 0;

/**
 * How many workflow runs on the board's CLI stopped to wait for the user's
 * answer: a chat turn that changed it ended on a question, so the next plain
 * message answers it (a new topic after a finished workflow does not).
 */
export function harnessWorkflowRuns(): number {
  return awaitingRuns;
}

let awaitCounter = 0;

/** The task for a follow-up: carry on from the workflow's question, with the conversation. */
export function continueTask(answer: string, history: string): string {
  return [
    'Continue the workflow from where it stopped: the user has answered. Re-read the skill and its current step, then carry on.',
    history ? `Conversation so far:\n${history}` : '',
    `The user's latest message: ${answer}`,
  ].filter(Boolean).join('\n\n');
}

/** Copy the workflow's skill into the output folder; its path relative to the project, if it is a known skill. */
export function stageWorkflowSkill(workflowPath: string | undefined, outputFolder: string, workspaceDir: string): string | undefined {
  if (!workflowPath) return undefined;
  const id = path.basename(path.dirname(workflowPath));
  const { skills } = materializeSkills([id], listSkills(workspaceDir), path.join(outputFolder, '_terminal-output', 'skills'), workspaceDir);
  return skills[0]?.path;
}

/** The prompt that has the CLI run a BMAD workflow in this project. */
export function workflowPrompt(opts: {
  task: string;
  artifact: { type?: string; id?: string } | null;
  skillPath?: string;
  workflowName?: string;
  outputFolder: string;
  workspaceDir: string;
  schema?: string;
  /** Where to signal "waiting for the user's answer". */
  awaitingPath?: string;
}): string {
  const artifacts = path.relative(opts.workspaceDir, opts.outputFolder).replace(/\\/g, '/') || '.';
  return [
    'You are a BMAD agent working in this project through Agile Agent Canvas.',
    opts.skillPath
      ? `Run the BMAD workflow \`${opts.workflowName ?? 'workflow'}\`: read ${opts.skillPath} and every step, template or data file it points to (they sit next to it), and follow it.`
      : opts.workflowName ? `Run the BMAD workflow \`${opts.workflowName}\`.` : '',
    `The project's BMAD artifacts are JSON files under \`${artifacts}/\`. Create or update the artifact this task is about there, keeping each file's structure; the canvas reloads files you change.`,
    opts.schema ? `The artifact must match this JSON schema:\n\`\`\`json\n${opts.schema}\n\`\`\`` : '',
    opts.artifact
      ? `Current artifact (${opts.artifact.type ?? 'artifact'} ${opts.artifact.id ?? ''}):\n\`\`\`json\n${JSON.stringify(opts.artifact, null, 2)}\n\`\`\``
      : 'There is no artifact yet: this task creates it.',
    `Task: ${opts.task}`,
    "Honour the workflow's checkpoints: where it says to stop for the user, stop and ask in your reply.",
    opts.awaitingPath ? `If you stop to wait for the user's answer, also create this empty file: ${opts.awaitingPath.replace(/\\/g, '/')} (only then).` : '',
  ].filter(Boolean).join('\n\n');
}

/** Run a chat command's BMAD workflow on the board's CLI, answering in the chat. */
export async function runWorkflowOnHarness(run: HarnessWorkflowRun, stream: vscode.ChatResponseStream, token: vscode.CancellationToken): Promise<void> {
  const target = run.model.harness;
  if (!target) return;
  lastWorkflow = { artifact: run.artifact, workflowPath: run.workflowPath, bmadPath: run.bmadPath };
  const workflowName = run.workflowPath ? path.basename(path.dirname(run.workflowPath)) : undefined;
  let skillPath: string | undefined;
  try {
    skillPath = stageWorkflowSkill(run.workflowPath, target.outputFolder, target.workspaceDir);
  } catch {
    skillPath = undefined; // the task text still says what to do
  }
  if (run.bmadPath && !schemaValidator.isInitialized()) {
    try { schemaValidator.init(run.bmadPath); } catch { /* no schema in the prompt then */ }
  }
  const schema = run.artifact?.type ? schemaValidator.getSchemaContent(run.artifact.type) ?? undefined : undefined;
  stream.markdown(`*${run.continuing ? 'Continuing' : 'Running'} BMAD workflow${workflowName ? ` \`${workflowName}\`` : ''} on ${run.model.label}…*\n\n`);
  // The CLI says it stopped for the user's answer by creating this file (kept out of the chat text).
  const awaitingPath = path.join(target.outputFolder, '_terminal-output', 'chat', `awaiting-${Date.now()}-${++awaitCounter}`);
  const prompt = workflowPrompt({
    task: run.task, artifact: run.artifact, skillPath, workflowName,
    outputFolder: target.outputFolder, workspaceDir: target.workspaceDir, schema, awaitingPath,
  });
  try {
    await streamChatResponse(run.model, [{ role: 'user', content: prompt }], stream, token);
  } finally {
    if (fs.existsSync(awaitingPath)) {
      awaitingRuns++;
      try { fs.rmSync(awaitingPath, { force: true }); } catch { /* best effort */ }
    }
  }
}
