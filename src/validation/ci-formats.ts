// ─── Validation findings for CI ─────────────────────────────────────────────
//   github — GitHub Actions workflow commands (::error / ::warning), which
//            show as annotations on the pull request, on the artifact's line
//   sarif  — SARIF 2.1.0, for GitHub code scanning and other tools
// Pure: findings + where each artifact id is written → text.

import type { IdLocation } from './locate';
import type { ValidationFinding } from './types';

/** Where a finding sits: a repository-relative path (forward slashes) and a 1-based line. */
export interface FindingPlace {
  file: string;
  line: number;
}

export function placeOf(f: ValidationFinding, locations: ReadonlyMap<string, IdLocation>, relative: (abs: string) => string): FindingPlace | undefined {
  const loc = locations.get(f.artifactId);
  if (!loc) return undefined;
  const file = relative(loc.path).replace(/\\/g, '/');
  // Outside the working directory (or on another drive) the path names no file in the repository.
  if (!file || /^(\.\.(\/|$)|\/|[A-Za-z]:)/.test(file)) return undefined;
  return { file, line: loc.line + 1 };
}

/** Workflow-command data escaping (message) and property escaping (file, title). */
const escapeData = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function toGithubAnnotations(findings: readonly ValidationFinding[], place: (f: ValidationFinding) => FindingPlace | undefined): string {
  return findings.map(f => {
    const where = place(f);
    const props = [
      ...(where ? [`file=${escapeProperty(where.file)}`, `line=${where.line}`] : []),
      `title=${escapeProperty(`${f.ruleId} ${f.artifactId}`)}`,
    ].join(',');
    return `::${f.severity === 'error' ? 'error' : 'warning'} ${props}::${escapeData(`${f.artifactId}: ${f.message}. ${f.hint}`)}`;
  }).join('\n') + (findings.length ? '\n' : '');
}

export function toSarif(findings: readonly ValidationFinding[], place: (f: ValidationFinding) => FindingPlace | undefined): string {
  const ruleIds = [...new Set(findings.map(f => f.ruleId))];
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'aac',
          informationUri: 'https://github.com/msayedshokry/AgileAgentCanvasExt',
          rules: ruleIds.map(id => ({ id, name: id, shortDescription: { text: id.replace(/-/g, ' ') } })),
        },
      },
      results: findings.map(f => {
        const where = place(f);
        return {
          ruleId: f.ruleId,
          ruleIndex: ruleIds.indexOf(f.ruleId),
          level: f.severity === 'error' ? 'error' : 'warning',
          message: { text: `${f.artifactId}: ${f.message}. ${f.hint}` },
          ...(where ? { locations: [{ physicalLocation: { artifactLocation: { uri: encodeURI(where.file), uriBaseId: '%SRCROOT%' }, region: { startLine: where.line } } }] } : {}),
          partialFingerprints: { artifactRule: `${f.ruleId}/${f.artifactId}/${f.ref?.target ?? ''}` },
        };
      }),
    }],
  };
  return JSON.stringify(sarif, null, 2) + '\n';
}
