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

type ToolbarUi = Pick<MindmapInteraction, 'foldAll' | 'unfoldAll' | 'showToLevel' | 'problemsOnly' | 'setProblemsOnly'>;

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
    </span>
  );
}
