/**
 * Status row of a mind-map card: progress of the work underneath, test
 * results, code files, UX coverage, extra requirements an epic traces to,
 * validation gaps and the card's Next Up step. Each chip names itself in
 * full for screen readers and tooltips; the visible text stays short.
 */
import type { Artifact, EpicMetadata } from '../types';
import type { MindmapNodeInfo } from './mindmap-layout';
import { Icon } from './Icon';
import { CardSignalChips, hasCardSignals } from './CardSignalChips';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Requirements an epic traces to besides the one it sits under. */
export function otherTracedRequirements(artifact: Artifact): string[] {
  if (artifact.type !== 'epic') return [];
  const reqs = (artifact.metadata as EpicMetadata | undefined)?.functionalRequirements ?? [];
  return reqs.filter(r => r && r !== artifact.parentId);
}

export function MindmapCardFooter({ artifact, info }: { artifact: Artifact; info?: MindmapNodeInfo }) {
  const traced = otherTracedRequirements(artifact);
  const progress = info?.progress;
  const { validation } = artifact;
  const hasGap = !!validation && (validation.errors > 0 || validation.warnings > 0);
  if (!progress && traced.length === 0 && !hasGap && !hasCardSignals(artifact)) return null;
  const progressText = progress ? `${progress.done} of ${progress.total} ${progress.unit} done` : '';

  return (
    <div className="mindmap-card-footer">
      <CardSignalChips artifact={artifact} />
      {progress && (
        <span className="mindmap-progress" title={progressText} aria-label={progressText}>
          <span className="mindmap-progress-track">
            <span
              className="mindmap-progress-fill"
              style={{ transform: `scaleX(${progress.total ? progress.done / progress.total : 0})` }}
            />
          </span>
          <span className="mindmap-progress-label">{progress.done}/{progress.total}</span>
        </span>
      )}
      {traced.length > 0 && (
        <span className="mindmap-trace-chip" title={`Also traces to ${traced.join(', ')}`}>+{traced.length} FR</span>
      )}
      {hasGap && validation && (
        <span
          className={`validation-badge mindmap-gap-badge${validation.errors > 0 ? ' has-errors' : ''}`}
          title={validation.messages.join('\n')}
          aria-label={`${plural(validation.errors, 'validation error')}, ${plural(validation.warnings, 'warning')}`}
        >
          <Icon name="risk" size={10} /> {validation.errors + validation.warnings}
        </span>
      )}
    </div>
  );
}
