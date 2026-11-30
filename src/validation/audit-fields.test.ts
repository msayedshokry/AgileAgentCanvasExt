import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { diffArtifactDocs, fieldChangesOf, gitShow } from './audit-fields';

const doc = (stories: unknown[], meta: Record<string, unknown> = {}) => JSON.stringify({ metadata: { timestamps: { lastModified: 't' }, ...meta }, content: { id: 'EPIC-1', title: 'E', stories } });

describe('field-level audit', () => {
  it('names each artifact field that changed, with values for status-like fields, and ignores save times', () => {
    const before = doc([{ id: 'S-1.1', title: 'Place order', status: 'draft' }, { id: 'S-1.2', title: 'Old' }]);
    const after = doc([{ id: 'S-1.1', title: 'Place an order', status: 'done' }, { id: 'S-1.3', title: 'New' }], { timestamps: { lastModified: 'later' } });
    expect(diffArtifactDocs(before, after)).toEqual([
      'S-1.1 title changed', 'S-1.1 status draft → done', 'S-1.3 added', 'S-1.2 removed',
    ]);
    expect(diffArtifactDocs(before, before)).toEqual([]);
    expect(diffArtifactDocs(undefined, doc([]))).toEqual(['EPIC-1 added']);
  });

  it('reads both sides of a real commit from git', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-audit-'));
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' }).toString();
    try {
      git('init', '-q');
      fs.writeFileSync(path.join(dir, 'reqs.json'), JSON.stringify({ items: [{ id: 'FR-1', title: 'A', status: 'draft' }] }));
      git('add', '.'); git('commit', '-qm', 'one');
      fs.writeFileSync(path.join(dir, 'reqs.json'), JSON.stringify({ items: [{ id: 'FR-1', title: 'A', status: 'approved' }] }));
      git('add', '.'); git('commit', '-qm', 'two');
      const sha = git('rev-parse', 'HEAD').trim();
      expect(fieldChangesOf(sha, ['reqs.json', 'notes.md'], gitShow(dir))).toEqual(['FR-1 status draft → approved']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
