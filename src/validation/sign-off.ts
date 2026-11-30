// ─── Sign-off and audit trail ───────────────────────────────────────────────
// A person signs off a requirement or story: who, when, and a hash of its text
// then (`signOffs`, newest last). Changing the text afterwards makes the
// sign-off outdated (`outdated-sign-off`) until someone signs off again. The
// audit trail lists every sign-off with the git history of the artifact
// files. Pure, except `readArtifactGitLog`, which runs git.

import { execFileSync } from 'child_process';
import { auditedFiles, fieldChangesOf, gitShowFrom, readBlobs } from './audit-fields';
import type { ProjectIndex } from './project-index';
import { currentHash, textHash } from './suspect-links';
import type { ValidationFinding } from './types';

export interface SignOff {
  by: string;
  /** ISO time. */
  at: string;
  hash: string;
}

/** What a story says (its meaning, not its progress). */
const STORY_TEXT = ['title', 'description', 'userStory', 'acceptanceCriteria'] as const;
const KEEP = 20;

/** Current text hash of a requirement or story; undefined for anything else. */
export function signOffHash(index: ProjectIndex, id: string): string | undefined {
  if (index.requirements.has(id)) return currentHash(index, id);
  const story = index.stories.get(id)?.story;
  return story ? textHash(story as unknown as Record<string, unknown>, STORY_TEXT) : undefined;
}

export function readSignOffs(v: unknown): SignOff[] {
  if (!Array.isArray(v)) return [];
  return v.filter((s): s is SignOff => !!s && typeof s === 'object'
    && ['by', 'at', 'hash'].every(k => typeof (s as Record<string, unknown>)[k] === 'string'));
}

export function addSignOff(existing: unknown, signOff: SignOff): SignOff[] {
  return [...readSignOffs(existing), signOff].slice(-KEEP);
}

function signOffsOf(index: ProjectIndex, id: string): SignOff[] {
  const req = index.requirements.get(id);
  const raw = req ? (req.data as { signOffs?: unknown }).signOffs : (index.stories.get(id)?.story as { signOffs?: unknown } | undefined)?.signOffs;
  return readSignOffs(raw);
}

/** Requirements and stories whose latest sign-off no longer matches their text. */
export function outdatedSignOffs(index: ProjectIndex): ValidationFinding[] {
  const ids: Array<[string, 'requirement' | 'story']> = [
    ...[...index.requirements.keys()].map((id): [string, 'requirement'] => [id, 'requirement']),
    ...[...index.stories.keys()].map((id): [string, 'story'] => [id, 'story']),
  ];
  return ids.flatMap(([id, artifactType]) => {
    const last = signOffsOf(index, id).at(-1);
    if (!last || last.hash === signOffHash(index, id)) return [];
    return [{
      ruleId: 'outdated-sign-off' as const, severity: 'warning' as const, artifactId: id, artifactType,
      message: `Signed off by ${last.by} on ${last.at.slice(0, 10)}, but changed since`,
      hint: `Review the change to ${id} and sign it off again (Sign Off), or undo the change.`,
    }];
  });
}

export interface AuditRow {
  date: string;
  kind: 'sign-off' | 'change';
  who: string;
  what: string;
  /** Commit id for changes; the text hash for sign-offs. */
  ref: string;
  /** Full commit id (changes only). */
  sha?: string;
  /** Repository-relative files the commit changed (changes only). */
  files?: string[];
  /** Per-artifact field changes of a commit (audit-fields.ts). */
  fields?: string[];
}

export function signOffRows(index: ProjectIndex): AuditRow[] {
  const ids = [...index.requirements.keys(), ...index.stories.keys()];
  return ids.flatMap(id => {
    const now = signOffHash(index, id);
    return signOffsOf(index, id).map(s => ({
      date: s.at, kind: 'sign-off' as const, who: s.by,
      what: `${id} signed off${s.hash === now ? '' : ' (text changed since)'}`, ref: s.hash,
    }));
  });
}

/** One row per commit that changed an artifact file: `git log` with ␟-separated fields and the files. */
export function parseArtifactLog(out: string): AuditRow[] {
  return out.split('\x1e').map(c => c.trim()).filter(Boolean).flatMap(c => {
    const [head, ...fileLines] = c.split(/\r?\n/);
    const [sha, date, author, subject] = head.split('\x1f');
    if (!sha || !date) return [];
    const files = fileLines.map(f => f.trim()).filter(Boolean);
    return [{ date, kind: 'change' as const, who: author ?? '', what: `${subject ?? ''} (${files.length} file${files.length === 1 ? '' : 's'}: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''})`, ref: sha.slice(0, 10), sha, files }];
  });
}

/** Commits that changed the artifacts folder, newest first; [] outside git. */
/** Commits that get field-level detail (newest first): it costs two `git show` per file. */
export const FIELD_DETAIL_COMMITS = 100;

export function readArtifactGitLog(root: string, folder: string, max = 500, fieldsFor = FIELD_DETAIL_COMMITS): AuditRow[] {
  try {
    // --no-renames: a renamed file shows as removed + added, so both versions can be read by name.
    const out = execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', 'log', `-n${max}`, '--no-renames', '--format=%x1e%H%x1f%aI%x1f%an%x1f%s', '--name-only', '--', folder],
      { maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
    const rows = parseArtifactLog(out);
    const detailed = rows.slice(0, fieldsFor).filter(r => r.sha && r.files?.length);
    // Every version needed, read by one git process.
    const blobs = readBlobs(root, detailed.flatMap(r => auditedFiles(r.files!).flatMap(f => [`${r.sha}^:${f}`, `${r.sha}:${f}`])));
    const show = gitShowFrom(blobs);
    return rows.map((row, i) => (i < fieldsFor && row.sha && row.files?.length
      ? { ...row, fields: fieldChangesOf(row.sha, row.files, show) } : row));
  } catch {
    return [];
  }
}

export function sortAudit(rows: readonly AuditRow[]): AuditRow[] {
  return [...rows].sort((a, b) => b.date.localeCompare(a.date));
}

export function auditMarkdown(rows: readonly AuditRow[]): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, ' ');
  return ['# Audit trail', '', `${rows.length} entries, newest first.`, '', '| Date | Kind | Who | What | Ref |', '| --- | --- | --- | --- | --- |',
    ...rows.map(r => `| ${r.date.slice(0, 19).replace('T', ' ')} | ${r.kind} | ${esc(r.who)} | ${esc(r.what)}${fieldsCell(r, esc)} | \`${esc(r.ref)}\` |`), ''].join('\n');
}

const MAX_FIELDS_SHOWN = 12;

/** A commit's field changes under its subject, one per line in the cell. */
function fieldsCell(r: AuditRow, esc: (s: string) => string): string {
  if (!r.fields?.length) return '';
  const shown = r.fields.slice(0, MAX_FIELDS_SHOWN).map(esc).join('<br>');
  return `<br>${shown}${r.fields.length > MAX_FIELDS_SHOWN ? `<br>… ${r.fields.length - MAX_FIELDS_SHOWN} more` : ''}`;
}

export function auditCsv(rows: readonly AuditRow[]): string {
  const cell = (raw: string) => {
    const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return ['Date,Kind,Who,What,Changes,Ref', ...rows.map(r => [r.date, r.kind, r.who, r.what, (r.fields ?? []).join('; '), r.ref].map(cell).join(','))].join('\r\n') + '\r\n';
}
