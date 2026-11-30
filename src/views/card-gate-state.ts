// ─── Done-gate refusals that stay on the card ───────────────────────────────
// A move to Done the gate refused (dragged by you) is announced here; the
// board provider keeps it with the card's agent state, so closing and
// reopening the board still shows the reasons and their fixes. A later move
// of the card that goes through clears it.

import * as vscode from 'vscode';
import type { AgentFailure } from '../workflow/harness/agent-failure';

export interface CardGateEvent {
  artifactId: string;
  /** The refusal to show; undefined when the card moved and any refusal is stale. */
  failure?: AgentFailure;
}

export const cardGateState = new vscode.EventEmitter<CardGateEvent>();
