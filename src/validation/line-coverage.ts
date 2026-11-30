// ─── Line coverage per story (lcov) ─────────────────────────────────────────
// Coverage tools (istanbul/nyc, vitest, jest, c8, coverage.py with lcov
// output, JaCoCo via converters) write lcov.info: per source file, lines
// found and lines hit. A story's line coverage is that of its code files
// (code-links.ts): how much of what the story changed its tests exercise.
// `uncovered-story-code` (off by default) flags done stories below a
// threshold. Pure: report text and project in, numbers out.

import type { ProjectIndex } from './project-index';
import type { ValidationConfig } from './config';
import { storyCodeFiles } from './code-links';
import { projectTestFile } from './test-results';

export interface FileLines { found: number; hit: number }
export type LineCoverageMap = ReadonlyMap<string, FileLines>;

export const DEFAULT_COVERAGE_THRESHOLD = 80;

/** lcov.info → project-relative file → lines found / hit. Files outside the project are dropped. */
export function parseLcov(text: string, root?: string): Map<string, FileLines> {
  const out = new Map<string, FileLines>();
  let file: string | null = null;
  let found = 0, hit = 0, lf: number | undefined, lh: number | undefined;
  const flush = () => {
    if (file) {
      const lines = { found: lf ?? found, hit: lh ?? hit };
      const had = out.get(file);
      // The same file in two reports (two test runs): keep the better-covered reading.
      if (!had || lines.hit > had.hit) out.set(file, lines);
    }
    file = null; found = 0; hit = 0; lf = undefined; lh = undefined;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) { flush(); file = projectTestFile(line.slice(3).trim(), root); }
    else if (line.startsWith('DA:')) { found++; if (Number(line.slice(3).split(',')[1]) > 0) hit++; }
    else if (line.startsWith('LF:')) lf = Number(line.slice(3)) || 0;
    else if (line.startsWith('LH:')) lh = Number(line.slice(3)) || 0;
    else if (line === 'end_of_record') flush();
  }
  flush();
  return out;
}

/** Several reports into one map (the better reading of each file wins). */
export function mergeCoverage(maps: readonly LineCoverageMap[]): Map<string, FileLines> {
  const out = new Map<string, FileLines>();
  for (const m of maps) for (const [f, l] of m) if (!out.has(f) || l.hit > out.get(f)!.hit) out.set(f, l);
  return out;
}

export interface StoryCoverage { found: number; hit: number; pct: number; files: number }

/** A story's line coverage over its code files that the reports know; undefined when none are known. */
export function storyCoverage(index: ProjectIndex, storyId: string, config: ValidationConfig): StoryCoverage | undefined {
  const map = config.lineCoverage;
  if (!map?.size) return undefined;
  let found = 0, hit = 0, files = 0;
  for (const f of storyCodeFiles(index, storyId, config)) {
    const lines = map.get(f.path.replace(/\\/g, '/').replace(/^\.\//, ''));
    if (!lines) continue;
    found += lines.found; hit += lines.hit; files++;
  }
  if (!files || !found) return undefined;
  return { found, hit, files, pct: Math.round((hit / found) * 100) };
}
