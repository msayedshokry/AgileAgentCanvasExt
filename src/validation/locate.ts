// ─── Locate artifact ids in files ───────────────────────────────────────────
// Finds where `"id": "<ID>"` is written, so validation findings can be shown
// on the right line in the Problems panel. Pure: works on file text.
// One pass per file, stopping once every wanted id is found.

export interface FileText {
  path: string;
  text: string;
}

export interface IdLocation {
  path: string;
  /** 0-based line */
  line: number;
  /** 0-based column of the `"id"` key */
  column: number;
}

const ID_PATTERN = /"id"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/** First occurrence of each id, searching files in the order given. */
export function locateArtifactIds(files: readonly FileText[], ids: Iterable<string>): Map<string, IdLocation> {
  const wanted = new Set(ids);
  const found = new Map<string, IdLocation>();
  for (const file of files) {
    if (found.size === wanted.size) break;
    let lineStart = 0;
    let line = 0;
    let scanned = 0;
    for (const match of file.text.matchAll(ID_PATTERN)) {
      const id = match[1];
      if (!wanted.has(id) || found.has(id)) continue;
      const index = match.index ?? 0;
      for (let i = scanned; i < index; i++) {
        if (file.text.charCodeAt(i) === 10) { line++; lineStart = i + 1; }
      }
      scanned = index;
      found.set(id, { path: file.path, line, column: index - lineStart });
      if (found.size === wanted.size) break;
    }
  }
  return found;
}
