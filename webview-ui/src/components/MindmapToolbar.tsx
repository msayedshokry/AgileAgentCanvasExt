/**
 * Mind-map controls shown in the mode bar: fold/unfold everything, show the
 * tree down to a level, and narrow it to problem paths.
 */
import type { MindmapInteraction } from './useMindmapInteraction';

/** Hierarchy levels offered in "Show to" (values match mindmap-layout levels). */
const LEVELS = [
  { level: 3, label: 'Requirements' },
  { level: 4, label: 'Epics' },
  { level: 5, label: 'Stories' },
] as const;

/** Statuses offered for picked cards (the store and harness still check each change). */
const STATUSES = ['draft', 'ready', 'in-progress', 'review', 'done', 'blocked'] as const;

type ToolbarUi = Pick<MindmapInteraction,
  'foldAll' | 'unfoldAll' | 'showToLevel' | 'problemsOnly' | 'setProblemsOnly'
> & Partial<Pick<MindmapInteraction,
  'picked' | 'setPickedStatus' | 'deletePicked' | 'foldPicked' | 'clearPicks' | 'lastMoves' | 'undoLastMove'
>>;

/** Actions for the Ctrl/Cmd-click selection, shown in their own bar at the bottom. */
export function PickedActions({ ui }: { ui: ToolbarUi }) {
  const count = ui.picked?.size ?? 0;
  if (count === 0) return null;
  return (
    <div className="mindmap-picked-bar" role="group" aria-label={`${count} picked cards`}>
      <span className="mindmap-picked-count">{count} picked</span>
      <label className="mindmap-toolbar-select">
        <span className="sr-only">Set status of picked cards</span>
        <select value="" onChange={e => { if (e.target.value) ui.setPickedStatus?.(e.target.value); }}>
          <option value="" disabled>Set status…</option>
          {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
        </select>
      </label>
      <button type="button" className="mindmap-tool-btn" onClick={ui.foldPicked}>Fold</button>
      <button type="button" className="mindmap-tool-btn mindmap-danger-btn" onClick={ui.deletePicked}>Delete…</button>
      <button type="button" className="mindmap-tool-btn" onClick={ui.clearPicks}>Clear</button>
    </div>
  );
}

export function MindmapToolbar({ ui }: { ui: ToolbarUi }) {
  return (
    <span className="mindmap-toolbar" role="group" aria-label="Mind map view">
      <button type="button" className="mindmap-tool-btn" disabled={ui.problemsOnly} onClick={ui.foldAll}>
        Fold all
      </button>
      <button type="button" className="mindmap-tool-btn" disabled={ui.problemsOnly} onClick={ui.unfoldAll}>
        Unfold all
      </button>
      <label className="mindmap-toolbar-select">
        <span>Show to</span>
        <select
          disabled={ui.problemsOnly}
          value=""
          onChange={e => { if (e.target.value) ui.showToLevel(Number(e.target.value)); }}
        >
          <option value="" disabled>Level…</option>
          {LEVELS.map(l => <option key={l.level} value={l.level}>{l.label}</option>)}
        </select>
      </label>
      <button
        type="button"
        className={`mindmap-tool-btn mindmap-problems-toggle${ui.problemsOnly ? ' is-on' : ''}`}
        aria-pressed={ui.problemsOnly}
        title="Show only blocked or failed cards and cards with validation gaps, with their parents"
        onClick={() => ui.setProblemsOnly(!ui.problemsOnly)}
      >
        Problems only
      </button>
      {(ui.lastMoves?.length ?? 0) > 0 && (
        <button type="button" className="mindmap-tool-btn" title="Put the last moved cards back (Ctrl+Z)" onClick={ui.undoLastMove}>
          Undo move
        </button>
      )}
    </span>
  );
}
