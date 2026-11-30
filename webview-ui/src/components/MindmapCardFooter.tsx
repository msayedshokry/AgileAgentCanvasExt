/**
 * Status row of a mind-map card: progress of the work underneath, test
 * results, code files, UX coverage, extra requirements an epic traces to,
 * validation gaps and the card's Next Up step. Each chip names itself in
 * full for screen readers and tooltips; the visible text stays short.
 */
import type { Artifact, EpicMetadata } from '../types';
import type { MindmapNodeInfo } from './mindmap-layout';
import { Icon } from './Icon';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Requirements an epic traces to besides the one it sits under. */
export function otherTracedRequirements(artifact: Artifact): string[] {
  if (artifact.type !== 'epic') return [];
  const reqs = (artifact.metadata as EpicMetadata | undefined)?.functionalRequirements ?? [];
  return reqs.filter(r => r && r !== artifact.parentId);
}

function Chip({ className, label, children }: { className: string; label: string; children: React.ReactNode }) {
  return <span className={`mindmap-chip ${className}`} title={label} aria-label={label}>{children}</span>;
}

export function MindmapCardFooter({ artifact, info }: { artifact: Artifact; info?: MindmapNodeInfo }) {
  const traced = otherTracedRequirements(artifact);
  const progress = info?.progress;
  const { validation, tests, code, ux, nextUp } = artifact;
  const hasGap = !!validation && (validation.errors > 0 || validation.warnings > 0);
  if (!progress && traced.length === 0 && !hasGap && !tests && !code && !ux?.length && !nextUp) return null;
  const progressText = progress ? `${progress.done} of ${progress.total} ${progress.unit} done` : '';

  return (
    <div className="mindmap-card-footer">
      {nextUp && (
        <Chip className="mindmap-nextup-chip" label={`Next up #${nextUp.rank}: ${nextUp.step} (${nextUp.role})`}>
          Next: {nextUp.step}
        </Chip>
      )}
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
      {tests && (
        <Chip
          className={`mindmap-tests-chip${tests.failed > 0 ? ' has-failures' : tests.passed === tests.total ? ' all-passed' : ''}`}
          label={`Tests: ${tests.passed} passed, ${tests.failed} failed, ${tests.total - tests.passed - tests.failed} not run`}
        >
          {tests.failed > 0 ? `✗${tests.failed}` : `✓${tests.passed}`}/{tests.total}
        </Chip>
      )}
      {code && (
        <Chip className="mindmap-code-chip" label={`Code: ${plural(code.files, 'file')} implement this story`}>
          {'</>'}{code.files}
        </Chip>
      )}
      {ux && ux.length > 0 && (
        <Chip className="mindmap-ux-chip" label={`UX: covered by ${ux.join(', ')}`}>UX {ux.length}</Chip>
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
