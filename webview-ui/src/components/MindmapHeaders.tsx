/**
 * Mind-map column headers.
 *
 * `MindmapHeaders` draws them inside the zoomed content layer (so they pan,
 * zoom and appear in screenshots with the tree). `PinnedMindmapHeaders`
 * draws screen-space copies stuck below the toolbar once the in-content
 * headers scroll out of view, so a tall tree never loses its column labels.
 */
import type { MindmapColumn, MindmapGroup } from './mindmap-layout';

/** Screen y the pinned headers stick to (just below the floating toolbar). */
export const PIN_TOP = 52;

function HeaderContent({ label, count }: { label: string; count: number }) {
  return (
    <>
      <span className="mindmap-column-label" title={label}>{label}</span>
      <span className="mindmap-column-count">{count}</span>
    </>
  );
}

export function MindmapHeaders({ columns, groups, hidden }: {
  columns: MindmapColumn[];
  groups: MindmapGroup[];
  /** Hide the column headers while pinned copies are showing. */
  hidden: boolean;
}) {
  return (
    <>
      {columns.map(col => (
        <div
          key={`mm-col-${col.index}`}
          className={`mindmap-column-header phase-${col.phase}`}
          style={{ left: col.x, top: col.y, width: col.width, visibility: hidden ? 'hidden' : undefined }}
        >
          <HeaderContent label={col.label} count={col.count} />
        </div>
      ))}
      {groups.map(g => (
        <div
          key={`mm-group-${g.label}`}
          className="mindmap-column-header mindmap-group-header"
          style={{ left: g.x, top: g.y, width: g.width }}
        >
          <HeaderContent label={g.label} count={g.count} />
        </div>
      ))}
    </>
  );
}

/** True when the in-content headers have scrolled above the pin line. */
export function headersArePinned(columns: MindmapColumn[], panY: number, zoom: number): boolean {
  return columns.length > 0 && panY + columns[0].y * zoom < PIN_TOP;
}

export function PinnedMindmapHeaders({ columns, pan, zoom }: {
  columns: MindmapColumn[];
  pan: { x: number; y: number };
  zoom: number;
}) {
  return (
    <div className="mindmap-pinned-headers" aria-hidden="true">
      {columns.map(col => (
        <div
          key={`mm-pin-${col.index}`}
          className={`mindmap-column-header is-pinned phase-${col.phase}`}
          style={{ left: pan.x + col.x * zoom, top: PIN_TOP, width: col.width * zoom }}
        >
          <HeaderContent label={col.label} count={col.count} />
        </div>
      ))}
    </div>
  );
}
