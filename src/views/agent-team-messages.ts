// ─── Agent team messages for the Agentic Kanban ─────────────────────────────
// Webview ⇄ extension protocol for named agents: send the roster, the
// installed CLIs and their models, create/edit/delete agents, assign cards,
// open the team file. The rules live in workflow/harness/agent-team.ts and
// workflow/harness/model-discovery.ts.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { HARNESS_ADAPTERS, getHarnessAdapter } from '../workflow/harness/harness-adapters';
import { isOnPathCached } from '../workflow/harness/board-harness';
import { askBoardModel } from '../workflow/harness/board-ask';
import {
  AGENT_TEAM_FILE, AGENT_TEAM_TEMPLATE, agentIdFor, effectiveRoster, readAgentTeam, validateAgent, withAgent, withAssignment,
  withoutAgent, writeAgentTeam, materializeRoster,
} from '../workflow/harness/agent-team';
import { addFromLibrary, libraryFile, readLibrary, removeFromLibrary, saveToLibrary, writeLibrary } from '../workflow/harness/agent-library';
import { discoverModels, supportsModelDiscovery } from '../workflow/harness/model-discovery';
import { listSkills } from '../workflow/harness/skill-catalog';
import { buildAgentBrief } from '../workflow/harness/agent-brief';
import { usageByAgent } from '../workflow/harness/agent-usage';
import { readRunHistory } from '../workflow/harness/run-history';
import { getOutputFolder } from '../workflow/kanban-verdict';
import { leadCoordinator } from './lead-coordinator';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { unusedAvatar } from '../workflow/harness/agent-avatars';
import { agentBuilderPrompt, parseAgentDraft, type AgentDraft } from '../workflow/harness/agent-builder';
import { budgetBlockReason, DRAFT_WORKFLOW } from '../workflow/harness/one-off-runs';
import { readAgentJobs, writeAgentJob, type AgentJob } from '../workflow/autopilot/agent-jobs';
import { TRIGGER_EVENTS, type TriggerEvent } from '../workflow/autopilot/autopilot-config';

const logger = createLogger('agent-team-messages');
const HANDLED = new Set([
  'kanban:getAgentTeam', 'kanban:assignAgent', 'kanban:editAgentTeam', 'kanban:listModels', 'kanban:saveAgent', 'kanban:deleteAgent', 'kanban:draftAgent',
  'kanban:getAgentLibrary', 'kanban:saveToLibrary', 'kanban:addFromLibrary', 'kanban:removeFromLibrary',
  'kanban:listSkills', 'kanban:getUsage', 'kanban:previewBrief', 'kanban:cancelDraft', 'kanban:enableAutopilots',
]);

/** Autopilots (and so agents' own jobs) run only with this user setting on. */
const autopilotsEnabled = () => vscode.workspace.getConfiguration('agileagentcanvas').get<boolean>('autopilots.enabled', false) === true;

/** The job the editor sent, or undefined for "does not work on its own". */
function jobFrom(raw: unknown): AgentJob | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const j = raw as Record<string, unknown>;
  if (j.enabled === false && !String(j.task ?? '').trim()) return undefined;
  const events = (Array.isArray(j.events) ? j.events : []).filter((e): e is TriggerEvent => (TRIGGER_EVENTS as readonly string[]).includes(String(e)));
  return { events, schedule: String(j.schedule ?? ''), task: String(j.task ?? '').slice(0, 8000), enabled: j.enabled !== false };
}

type Post = (message: Record<string, unknown>) => void;
type CardLookup = { findArtifactById(id: string): { type: string; artifact: unknown } | null };

interface InstalledCli {
  id: string;
  label: string;
  binary: string;
  /** The adapter passes a model flag for this CLI. */
  acceptsModel: boolean;
  /** The CLI can list its own models. */
  listsModels: boolean;
}

function installedClis(): InstalledCli[] {
  return HARNESS_ADAPTERS.flatMap((a) => {
    const binary = a.binaries.find((b) => isOnPathCached(b));
    return binary
      ? [{ id: a.id, label: a.label, binary, acceptsModel: a.acceptsModel === true, listsModels: supportsModelDiscovery(a.id) }]
      : [];
  });
}

function postTeam(post: Post): void {
  const { team, errors } = readAgentTeam(getOutputFolder());
  const installed = installedClis();
  post({
    type: 'kanban:agentTeam',
    agents: effectiveRoster(team, installed),
    assignments: team.assignments,
    rosterDefined: team.agents.length > 0,
    installed: installed.map(({ binary: _binary, ...cli }) => cli),
    errors,
    jobs: readAgentJobs(getOutputFolder()),
    autopilotsEnabled: autopilotsEnabled(),
  });
}

/** Your saved agents (home folder), for "Add from my agents". */
function postLibrary(post: Post): void {
  post({ type: 'kanban:agentLibrary', agents: readLibrary(), file: libraryFile() });
}

/** Library actions: save a project agent, add a saved one to the project, remove one. */
function libraryAction(type: string, id: string, post: Post): void {
  const folder = getOutputFolder();
  const library = readLibrary();
  if (type === 'kanban:saveToLibrary') {
    const agent = materializeRoster(readAgentTeam(folder).team).find((a) => a.id === id);
    if (agent) writeLibrary(libraryFile(), saveToLibrary(library, agent));
  } else if (type === 'kanban:addFromLibrary') {
    const saved = library.find((a) => a.id === id);
    if (saved) {
      writeAgentTeam(folder, addFromLibrary(readAgentTeam(folder).team, saved));
      postTeam(post);
    }
  } else if (type === 'kanban:removeFromLibrary') {
    writeLibrary(libraryFile(), removeFromLibrary(library, id));
  }
  postLibrary(post);
}

/** Giving an epic to the lead starts the lead on it, unless the epic is parked in backlog or done. */
function startLeadIfGiven(cardId: string, store?: CardLookup): void {
  const coordinator = leadCoordinator();
  const card = store?.findArtifactById(cardId);
  if (!coordinator || !card || !coordinator.owns({ id: cardId, type: card.type })) return;
  const status = String((card.artifact as { status?: unknown }).status ?? '');
  if (status !== 'backlog' && status !== 'done') void coordinator.start(cardId);
}

async function openTeamFile(): Promise<void> {
  const file = path.join(getOutputFolder(), AGENT_TEAM_FILE);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, AGENT_TEAM_TEMPLATE, 'utf-8');
  }
  await vscode.window.showTextDocument(vscode.Uri.file(file));
}

async function postModels(harness: string, post: Post): Promise<void> {
  const cli = installedClis().find((c) => c.id === harness);
  if (!cli) {
    post({ type: 'kanban:models', harness, models: [], supported: false, error: `${getHarnessAdapter(harness)?.label ?? harness} is not installed` });
    return;
  }
  post({ type: 'kanban:models', harness, ...(await discoverModels(cli.id, cli.binary)) });
}

function saveAgent(raw: unknown, post: Post): void {
  const folder = getOutputFolder();
  const { team } = readAgentTeam(folder);
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // A new agent gets an id from its name; an edited one keeps its id (and so its cards).
  const id = typeof input.id === 'string' && input.id
    ? input.id
    : agentIdFor(String(input.name ?? ''), new Set(team.agents.map((a) => a.id)));
  // A new agent gets an avatar nobody on the team has; people keep their initials unless they pick one.
  const isNew = !team.agents.some((a) => a.id === id);
  const avatar = input.avatar ?? (isNew && input.kind !== 'person' ? unusedAvatar(team.agents.map((a) => a.avatar)) : undefined);
  const result = validateAgent({ ...input, id, avatar, model: typeof input.model === 'string' ? input.model.trim() : input.model });
  if ('error' in result) {
    post({ type: 'kanban:agentError', error: result.error });
    return;
  }
  // The agent's own job ("Works on its own"), checked before anything is saved.
  if ('job' in input) {
    const job = jobFrom(input.job);
    const problem = job ? writeAgentJob(folder, result.agent.id, result.agent.name, job) : undefined;
    if (problem) {
      post({ type: 'kanban:agentError', error: problem });
      return;
    }
    if (!job) writeAgentJob(folder, result.agent.id, result.agent.name, undefined);
  }
  writeAgentTeam(folder, withAgent(team, result.agent));
  post({ type: 'kanban:agentSaved', id: result.agent.id });
  postTeam(post);
}

/** The draft in progress, so Stop (or closing the editor) can end it. */
let currentDraft: AbortController | undefined;

/** Stop the draft in progress, if any. */
export function cancelDraft(): void {
  currentDraft?.abort();
  currentDraft = undefined;
}

/** Draft an agent from a one-line description with the board's agent ("Build with AI"). */
async function draftAgent(message: Record<string, unknown>, post: Post): Promise<void> {
  const request = typeof message.request === 'string' ? message.request.trim().slice(0, 2000) : '';
  if (!request) {
    post({ type: 'kanban:agentDraft', error: 'Say what the agent should do first.' });
    return;
  }
  const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const skills = listSkills(ws).map(({ id, name, description }) => ({ id, name, description }));
  const clis = installedClis().map(({ id, label }) => ({ id, label }));
  const { team } = readAgentTeam(getOutputFolder());
  const current = (message.draft && typeof message.draft === 'object' ? message.draft : {}) as AgentDraft;
  const prompt = agentBuilderPrompt({ request, draft: current, team: team.agents.map((a) => ({ name: a.name, role: a.role })), skills, clis });
  const overBudget = budgetBlockReason(DRAFT_WORKFLOW);
  if (overBudget) {
    post({ type: 'kanban:agentDraft', error: overBudget });
    return;
  }
  cancelDraft();
  const controller = new AbortController();
  currentDraft = controller;
  const answer = await askBoardModel(prompt, { workflowId: DRAFT_WORKFLOW, signal: controller.signal });
  if (currentDraft === controller) currentDraft = undefined;
  // Stopped: the editor already moved on, so say nothing.
  if (controller.signal.aborted) return;
  if (!answer.ok) {
    post({ type: 'kanban:agentDraft', error: answer.error });
    return;
  }
  const result = parseAgentDraft(answer.text, { skills, clis });
  post(result.ok ? { type: 'kanban:agentDraft', draft: result.draft, via: answer.via } : { type: 'kanban:agentDraft', error: result.error });
}

/** The brief a draft agent would get on its next run, built by the same code a run uses. */
function previewBrief(raw: unknown): Record<string, unknown> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const result = validateAgent({ ...input, id: typeof input.id === 'string' && input.id ? input.id : 'new-agent' });
  if ('error' in result) return { type: 'kanban:briefPreview', error: result.error };
  const agent = result.agent;
  if (agent.kind === 'person') return { type: 'kanban:briefPreview', error: 'People get no brief: their cards never start an agent run.' };
  const folder = getOutputFolder();
  const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const roster = withAgent(readAgentTeam(folder).team, agent).agents;
  const catalog = listSkills(ws);
  const skills = (agent.skills ?? []).flatMap((id) => {
    const entry = catalog.find((c) => c.id === id);
    if (!entry || !ws) return [];
    const where = path.relative(ws, path.join(folder, '_terminal-output', 'skills', id, 'SKILL.md')).replace(/\\/g, '/');
    return [{ id, name: entry.name, description: entry.description, path: where }];
  });
  const brief = buildAgentBrief({ agent, cliLabel: getHarnessAdapter(agent.harness)?.label ?? agent.harness, model: agent.model, roster, notes: [], skills });
  return { type: 'kanban:briefPreview', brief };
}

/** Returns true when the message was one of ours. */
export async function handleAgentTeamMessage(
  message: { type: string; [key: string]: unknown },
  webview?: vscode.Webview,
  store?: CardLookup,
): Promise<boolean> {
  if (!HANDLED.has(message.type)) return false;
  const post: Post = (m) => { void webview?.postMessage(m); };
  try {
    switch (message.type) {
      case 'kanban:getAgentTeam':
        postTeam(post);
        break;
      case 'kanban:getAgentLibrary':
        postLibrary(post);
        break;
      case 'kanban:saveToLibrary':
      case 'kanban:addFromLibrary':
      case 'kanban:removeFromLibrary':
        if (typeof message.id === 'string') libraryAction(message.type, message.id, post);
        break;
      case 'kanban:assignAgent': {
        if (typeof message.artifactId !== 'string') break;
        const agentId = typeof message.agentId === 'string' && message.agentId ? message.agentId : null;
        const folder = getOutputFolder();
        writeAgentTeam(folder, withAssignment(readAgentTeam(folder).team, message.artifactId, agentId));
        postTeam(post);
        startLeadIfGiven(message.artifactId, store);
        break;
      }
      case 'kanban:listModels':
        if (typeof message.harness === 'string') await postModels(message.harness, post);
        break;
      case 'kanban:enableAutopilots':
        // Off by default (a cloned project cannot start agents on its own); you turn it on, for you.
        await vscode.workspace.getConfiguration('agileagentcanvas').update('autopilots.enabled', true, vscode.ConfigurationTarget.Global);
        postTeam(post);
        break;
      case 'kanban:saveAgent':
        saveAgent(message.agent, post);
        break;
      case 'kanban:deleteAgent': {
        if (typeof message.id !== 'string') break;
        const folder = getOutputFolder();
        writeAgentTeam(folder, withoutAgent(readAgentTeam(folder).team, message.id));
        writeAgentJob(folder, message.id, message.id, undefined); // its job goes with it
        postTeam(post);
        break;
      }
      case 'kanban:listSkills': {
        const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        post({ type: 'kanban:skills', skills: listSkills(ws).map(({ id, name, description, source }) => ({ id, name, description, source })) });
        break;
      }
      case 'kanban:draftAgent':
        await draftAgent(message, post);
        break;
      case 'kanban:cancelDraft':
        cancelDraft();
        break;
      case 'kanban:previewBrief':
        post(previewBrief(message.agent));
        break;
      case 'kanban:getUsage':
        post({ type: 'kanban:usage', usage: usageByAgent(readRunHistory(getOutputFolder(), 5000), Date.now()) });
        break;
      case 'kanban:editAgentTeam':
        await openTeamFile();
        break;
    }
  } catch (err) {
    logger.warn(`${message.type} failed: ${errMsg(err)}`);
    void vscode.window.showErrorMessage(`Agile Agent Canvas: ${errMsg(err)}`);
  }
  return true;
}
