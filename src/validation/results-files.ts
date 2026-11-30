// ─── Writing test results into the artifact files (CLI) ─────────────────────
// `aac import-results` records a run the same way Import Test Results does in
// VS Code: status, lastRunAt, runHistory and automatedIn on each matched test
// case. Outside VS Code there is no ArtifactStore, so the test-case objects are
// patched in the JSON files that hold them. Pure: file texts in, changed file
// texts out; the caller reads and writes the disk.

import type { FileText } from './locate';
import { mergeAutomatedIn, resultChanges } from './test-results';

export interface PatchResult {
  /** Files whose text changed (only these need writing). */
  files: FileText[];
  /** Test case ids that were updated. */
  updated: string[];
  /** JSON files that could not be parsed (left alone). */
  skipped: string[];
}

type Json = unknown;

/** Indent, line ending and final newline of a JSON file, so a rewrite only changes what it must. */
function layoutOf(text: string): { indent: string; eol: string; finalNewline: boolean } {
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
  return { indent, eol: text.includes('\r\n') ? '\r\n' : '\n', finalNewline: /\r?\n$/.test(text) };
}

export function patchTestCaseFiles(
  files: readonly FileText[],
  statuses: ReadonlyMap<string, 'passed' | 'failed'>,
  testFiles: ReadonlyMap<string, string[]>,
  ranAt: string,
  root?: string,
  /** What a pass of this test case was checked against (suspect-links.ts). */
  hashesFor: (tc: Record<string, unknown>) => Record<string, string> = () => ({}),
): PatchResult {
  const changed: FileText[] = [];
  const updated = new Set<string>();
  const skipped: string[] = [];
  for (const file of files) {
    let doc: Json;
    const bom = file.text.startsWith('\uFEFF') ? '\uFEFF' : '';
    try { doc = JSON.parse(file.text.slice(bom.length)); } catch { skipped.push(file.path); continue; } // not ours to touch
    let touched = false;
    const visit = (node: Json): void => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node as Record<string, Json>)) {
        if (key === 'testCases' && Array.isArray(value)) {
          for (const tc of value as Array<Record<string, unknown>>) {
            const id = tc && typeof tc.id === 'string' ? tc.id : '';
            if (!id || (!statuses.has(id) && !testFiles.has(id))) continue;
            if (statuses.has(id)) Object.assign(tc, resultChanges(tc, statuses.get(id)!, ranAt, hashesFor(tc)));
            const automatedIn = mergeAutomatedIn(tc.automatedIn, testFiles.get(id), root);
            if (automatedIn) tc.automatedIn = automatedIn;
            updated.add(id);
            touched = true;
          }
        } else {
          visit(value);
        }
      }
    };
    visit(doc);
    if (!touched) continue;
    const { indent, eol, finalNewline } = layoutOf(file.text);
    const text = bom + JSON.stringify(doc, null, indent).replace(/\n/g, eol) + (finalNewline ? eol : '');
    if (text !== file.text) changed.push({ path: file.path, text });
  }
  return { files: changed, updated: [...updated], skipped };
}
