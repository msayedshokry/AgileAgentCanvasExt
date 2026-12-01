// ─── Follow-up messages from a card to its agent ────────────────────────────
// `kanban:followUp` from the detail panel. If the card's agent loop is idle,
// the message is sent now as a rework run; if it is mid-run, it waits and is
// sent the moment the card's lock frees up. Rules live in
// workflow/harness/follow-up.ts.

import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ArtifactChanges } from '../types';
import { cleanFollowUp, FollowUpQueue, mergeFixRequests } from '../workflow/harness/follow-up';
import { concurrencyQueue } from '../workflow/concurrency-queue';
import { kanbanOrchestrator } from '../workflow/kanban-orchestrator';
import { appendNote } from '../workflow/harness/board-effects';
import { readAgentNotes, type AgentNote } from '../workflow/harness/agent-brief';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { recordYou } from '../workflow/run-thread';
import { getOutputFolder } from '../workflow/kanban-verdict';

const logger = createLogger('follow-up-messages');
const DRAIN_POLL_MS = 3000;

type Post = (message: Record<string, unknown>) => void;

export interface FollowUpDeps {
  readonly isBusy: (artifactId: string) => boolean;
  readonly run: (artifact: unknown) => Promise<unknown>;
  readonly pollMs?: number;
}

const DEFAULT_DEPS: FollowUpDeps = {
  isBusy: (id) => concurrencyQueue.isLocked(id),
  run: (artifact) => kanbanOrchestrator.runAutonomous(artifact, {}),
};

export class FollowUpSender {
  private readonly queue = new FollowUpQueue();
  private readonly waiting = new Map<string, ReturnType<typeof setInterval>>();

  constructor(private readonly store: ArtifactStore, private readonly deps: FollowUpDeps = DEFAULT_DEPS) {}

  /**
   * Send now, or queue until the card's current run ends. What you sent shows
   * on the card as a note from You (`note` replaces its text; false: no note).
   */
  async submit(artifactId: string, text: unknown, post: Post, opts: { note?: string | false } = {}): Promise<void> {
    const message = cleanFollowUp(text);
    if (!message || !this.store.findArtifactById(artifactId)) return;
    if (opts.note !== false) {
      await this.noteFromYou(artifactId, opts.note ?? message);
      post({ type: 'kanban:cardNotesChanged', artifactId });
    }
    const pending = this.queue.add(artifactId, message);
    if (this.deps.isBusy(artifactId)) {
      post({ type: 'kanban:followUpQueued', artifactId, pending });
      this.waitForIdle(artifactId, post);
      return;
    }
    await this.send(artifactId, post);
  }

  /**
   * A running agent reads the messages queued for its card (board_check_messages).
   * They are taken, so they are not sent again as a follow-up after the run.
   */
  takeForRun(artifactId: string): string[] {
    return this.queue.take(artifactId);
  }

  private async noteFromYou(artifactId: string, text: string): Promise<void> {
    const found = this.store.findArtifactById(artifactId);
    if (!found) return;
    const note: AgentNote = { author: 'You', text, at: new Date().toISOString().slice(0, 16).replace('T', ' ') };
    await this.store.updateArtifact(found.type, artifactId, {
      metadata: { agentNotes: appendNote(readAgentNotes(found.artifact), note) },
    } as ArtifactChanges);
  }

  dispose(): void {
    for (const timer of this.waiting.values()) clearInterval(timer);
    this.waiting.clear();
  }

  private waitForIdle(artifactId: string, post: Post): void {
    if (this.waiting.has(artifactId)) return;
    const timer = setInterval(() => {
      if (this.deps.isBusy(artifactId)) return;
      clearInterval(timer);
      this.waiting.delete(artifactId);
      void this.send(artifactId, post);
    }, this.deps.pollMs ?? DRAIN_POLL_MS);
    this.waiting.set(artifactId, timer);
  }

  /** One send per card at a time: two overlapping sends would each read the old fix requests and drop the other's. */
  private readonly sending = new Map<string, Promise<void>>();

  private send(artifactId: string, post: Post): Promise<void> {
    const run = (this.sending.get(artifactId) ?? Promise.resolve()).then(() => this.sendNow(artifactId, post));
    const settled = run.catch(() => undefined);
    this.sending.set(artifactId, settled);
    void settled.then(() => { if (this.sending.get(artifactId) === settled) this.sending.delete(artifactId); });
    return run;
  }

  private async sendNow(artifactId: string, post: Post): Promise<void> {
    const messages = this.queue.take(artifactId);
    const found = this.store.findArtifactById(artifactId);
    if (messages.length === 0 || !found) return;
    const metadata = (found.artifact as { metadata?: { fixRequests?: unknown } }).metadata;
    await this.store.updateArtifact(found.type, artifactId, {
      metadata: { fixRequests: mergeFixRequests(metadata?.fixRequests, messages) },
      status: 'ready-for-dev',
    } as ArtifactChanges);
    post({ type: 'kanban:followUpSent', artifactId, count: messages.length });
    const fresh = this.store.findArtifactById(artifactId)?.artifact ?? found.artifact;
    void this.deps.run(fresh).catch((err) => logger.warn(`Follow-up run for ${artifactId} failed: ${errMsg(err)}`));
  }
}

/** Add your message to the card's thread; the thread is a convenience, so a failure only logs. */
export function recordYouSafely(cardId: string, text: string): void {
  try { recordYou(getOutputFolder(), cardId, text); } catch (err) { logger.warn(`could not add your message to ${cardId}'s thread: ${errMsg(err)}`); }
}

let sender: FollowUpSender | undefined;

/** The one sender, so follow-ups and answers to questions share its queue. */
export function followUpSender(store: ArtifactStore): FollowUpSender {
  sender ??= new FollowUpSender(store);
  return sender;
}

/** Returns true when the message was ours. */
export async function handleFollowUpMessage(
  message: { type: string; [key: string]: unknown },
  store: ArtifactStore,
  webview?: vscode.Webview,
): Promise<boolean> {
  if (message.type !== 'kanban:followUp' || typeof message.artifactId !== 'string') return false;
  try {
    // The card page's conversation shows what you told the agent: only a message that will be sent, to a card that exists.
    const clean = cleanFollowUp(message.text);
    if (clean && store.findArtifactById(message.artifactId)) recordYouSafely(message.artifactId, clean);
    await followUpSender(store).submit(message.artifactId, message.text, (m) => { void webview?.postMessage(m); });
  } catch (err) {
    logger.warn(`kanban:followUp failed: ${errMsg(err)}`);
    // The page cleared its box: give the text back so nothing you typed is lost.
    void webview?.postMessage({ type: 'kanban:followUpFailed', artifactId: message.artifactId, text: message.text, error: errMsg(err) });
    void vscode.window.showErrorMessage(`Agile Agent Canvas: could not send the follow-up — ${errMsg(err)}`);
  }
  return true;
}
