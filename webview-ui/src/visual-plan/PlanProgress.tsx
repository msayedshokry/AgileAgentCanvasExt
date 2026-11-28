// What a plan's views show while its agent writes it: who is writing it, the
// last lines it printed, or that it is waiting for a free slot. The extension
// sends `visualPlan:progress` to every view that asked to watch the plan.

import { useEffect, useState } from 'react';
import { vscode } from '../vscodeApi';

export interface PlanProgress {
  planId: string;
  agent: string;
  state: 'waiting' | 'running';
  lines: string[];
  stoppable: boolean;
}

/** The latest progress of one plan, or undefined until the extension sends some. */
export function usePlanProgress(planId: string): PlanProgress | undefined {
  const [progress, setProgress] = useState<PlanProgress>();
  useEffect(() => {
    setProgress(undefined);
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.type === 'visualPlan:progress' && msg.progress?.planId === planId) setProgress(msg.progress as PlanProgress);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'visualPlan:watchProgress', planId });
    return () => window.removeEventListener('message', onMessage);
  }, [planId]);
  return progress;
}

/** Title, goal and details for a plan being written. */
export function PlanProgressDetails({ progress, goal }: { progress: PlanProgress | undefined; goal: string }) {
  const goalLine = <div className="vp-generating-goal">"{goal}"</div>;
  if (!progress) {
    return (
      <>
        <div className="vp-generating-title">Generating Visual Plan…</div>
        {goalLine}
        <div className="vp-generating-hint">
          The AI is analyzing your codebase and building a structured plan with
          file maps, diagrams, API specs, and task breakdowns.
        </div>
      </>
    );
  }
  if (progress.state === 'waiting') {
    return (
      <>
        <div className="vp-generating-title">Waiting to start</div>
        {goalLine}
        <div className="vp-generating-hint" data-testid="vp-progress-waiting">
          Another plan is being written. Up to 2 plans are written at a time; this one starts when a slot frees up.
        </div>
      </>
    );
  }
  return (
    <>
      <div className="vp-generating-title">{progress.agent} is writing this plan</div>
      {goalLine}
      {!progress.stoppable && (
        <div className="vp-generating-hint" data-testid="vp-progress-chat">
          It was sent to Copilot Chat, so the chat shows its progress. Deleting the plan here does not stop the chat; stop it there.
        </div>
      )}
      {progress.lines.length > 0 && (
        <pre className="vp-progress-log" role="log" aria-label={`What ${progress.agent} printed`} data-testid="vp-progress-log">
          {progress.lines.join('\n')}
        </pre>
      )}
    </>
  );
}
