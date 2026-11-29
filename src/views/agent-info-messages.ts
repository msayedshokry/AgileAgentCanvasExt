// ─── Agent info for a card ───────────────────────────────────────────────────
// kanban:fetchAgentInfo: the persona, run and trace details a card's agent tab shows.

import * as vscode from 'vscode';
import * as path from 'path';
import { ArtifactStore } from '../state/artifact-store';
import { concurrencyQueue } from '../workflow/concurrency-queue';
import { getTraceRecorder } from '../trace/trace-recorder';
import { terminalExecutor } from '../workflow/terminal-executor';
import { getPersonaForArtifactType } from '../chat/agent-personas';
import { readVerdictFile, resultFilePath, getOutputFolder } from '../workflow/kanban-verdict';

export async function handleAgentInfoMessage(
  message: { type: string; [key: string]: unknown },
  store: ArtifactStore,
  extensionUri: vscode.Uri,
  webview?: vscode.Webview,
): Promise<boolean> {
  switch (message.type) {
    case 'kanban:fetchAgentInfo': {
      const artifactId = typeof message.artifactId === 'string' ? message.artifactId : '';
      const found = store.findArtifactById(artifactId);

      // 1) Agent persona — resolve from artifact type
      let persona: { name: string; title: string; icon: string; role: string; communicationStyle: string } | undefined;
      if (found?.type) {
        const bmadPath = path.join(extensionUri.fsPath, 'resources', '_aac');
        const p = getPersonaForArtifactType(bmadPath, found.type);
        if (p) {
          persona = {
            name: p.name,
            title: p.title,
            icon: p.icon,
            role: p.role,
            communicationStyle: p.communicationStyle,
          };
        }
      }

      // 2) Terminal session info (if running in a terminal)
      const session = terminalExecutor.getTerminalSession(artifactId);
      const terminalInfo = session
        ? {
            workflowId: session.workflowId,
            agentRole: session.agentRole,
            provider: session.provider,
            startedAt: session.startedAt,
          }
        : undefined;

      // 3) Trace summary + RECENT entries (inline for the detail panel)
      let traceSummary: { decisions: number; toolCalls: number; errors: number } | undefined;
      let recentTrace: Array<{ ts: string; type: string; summary: string; isError?: boolean }> | undefined;
      try {
        const sid = session?.sessionId;
        if (sid) {
          const entries = await getTraceRecorder().getSessionTrace(sid);
          traceSummary = {
            decisions: entries.filter(e => e.type === 'decision').length,
            toolCalls: entries.filter(e => e.type === 'tool_call').length,
            errors: entries.filter(e => e.type === 'error').length,
          };
          // ponytail: cap inline trace at 8 entries — the panel is a summary,
          // the full trace viewer is one click away.
          recentTrace = entries.slice(-8).map(e => {
            const summary =
              e.data?.decision ||
              e.data?.error ||
              e.data?.toolName ||
              e.data?.changeSummary ||
              (e.data?.handoffFrom ? `handoff ${e.data.handoffFrom} → ${e.data.handoffTo}` : '');
            return {
              ts: e.timestamp,
              type: e.type,
              summary,
              isError: e.type === 'error',
            };
          });
        }
      } catch {
        // Trace recorder may not have data for this session
      }

      // 4) Latest verdict from the result file (writes only happen on a
      // successful poll, so this is the deterministic "what did the agent
      // conclude" signal that the detail panel was missing).
      let latestVerdict:
        | { verdict: string; summary?: string; fixRequests?: Array<{ failing_criterion?: string }>; sourcePath: string; readAt: string }
        | undefined;
      try {
        if (session?.workflowId) {
          const resultPath = resultFilePath(getOutputFolder(), artifactId, session.workflowId);
          const v = readVerdictFile(resultPath);
          if (v) {
            latestVerdict = {
              verdict: v.verdict,
              summary: v.summary,
              fixRequests: v.fixRequests,
              sourcePath: resultPath,
              readAt: new Date().toISOString(),
            };
          }
        }
      } catch {
        // verdict file is optional — absence is not an error
      }

      // 5) Lock detail + staleness. The user's most common confusion is
      // "card sits in in-progress forever" — that's almost always a stale
      // lock after the agent terminal died. Surface the age and whether
      // the holding terminal is still alive.
      let lockDetail:
        | { since: string; ageMs: number; holderAgent?: string; isStale: boolean; activeSession: boolean }
        | undefined;
      try {
        const lock = concurrencyQueue.getLock(artifactId);
        if (lock) {
          const sinceIso = lock.lockedAt instanceof Date ? lock.lockedAt.toISOString() : String(lock.lockedAt);
          const sinceMs = new Date(sinceIso).getTime();
          const ageMs = Math.max(0, Date.now() - (isFinite(sinceMs) ? sinceMs : Date.now()));
          // ponytail: "active" means the live terminal session currently owns
          // the same artifactId — lock.workflowId doesn't exist on LockEntry,
          // so we infer from the session instead.
          const activeSession = !!session;
          // Stale = lock older than 5min AND no live terminal holding it.
          // 5min is generous — normal dev-story runs finish in <90s.
          lockDetail = {
            since: sinceIso,
            ageMs,
            holderAgent: lock.agentName,
            isStale: ageMs > 5 * 60_000 && !activeSession,
            activeSession,
          };
        }
      } catch {
        // Concurrency queue may not expose a getter in every build
      }

      if (webview) {
        webview.postMessage({
          type: 'agentInfo',
          artifactId,
          persona,
          terminalInfo,
          traceSummary,
          latestVerdict,
          lockDetail,
          recentTrace,
        });
      }
      return true;
    }

    default:
      return false;
  }
}
