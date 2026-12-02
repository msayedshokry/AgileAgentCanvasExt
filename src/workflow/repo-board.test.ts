import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBoard, looksLikeCodeRepo, MAX_DIGEST_CHARS, MAX_STORIES, parseRepoBoard, previewLines, repoBoardPrompt, repoDigest, repoTree } from './repo-board';
import type { CardStore } from './quick-card';

let dir: string;
const write = (rel: string, content = '') => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-board-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('looksLikeCodeRepo', () => {
  it('is false for an empty folder and true with a manifest or src folder', () => {
    expect(looksLikeCodeRepo(dir)).toBe(false);
    write('src/index.ts');
    expect(looksLikeCodeRepo(dir)).toBe(true);
  });
});

describe('repoTree', () => {
  it('lists two levels, directories first, and skips build and dependency folders', () => {
    write('README.md');
    write('src/app.ts');
    write('src/lib/util.ts');
    write('node_modules/x/index.js');
    write('dist/out.js');
    expect(repoTree(dir)).toBe('src/\n  lib/\n  app.ts\nREADME.md');
  });
});

describe('repoDigest', () => {
  it('includes README, package.json summary, commits and TODOs', () => {
    write('README.md', '# Vet booking\nBook visits.');
    write('package.json', JSON.stringify({ name: 'vet', scripts: { test: 'vitest' }, dependencies: { react: '1' } }));
    const digest = repoDigest(dir, { gitLog: 'abc fix login', todos: 'src/a.ts:3: // TODO handle empty list' });
    expect(digest).toContain('## README (start)\n# Vet booking');
    expect(digest).toContain('scripts: test');
    expect(digest).toContain('dependencies: react');
    expect(digest).toContain('## Recent commits\nabc fix login');
    expect(digest).toContain('TODO handle empty list');
  });

  it('caps its size', () => {
    write('README.md', 'x'.repeat(200).concat('\n').repeat(60));
    const todos = Array.from({ length: 30 }, (_, i) => `f.ts:${i}: // TODO ${'y'.repeat(800)}`).join('\n');
    expect(repoDigest(dir, { todos }).length).toBeLessThanOrEqual(MAX_DIGEST_CHARS + 20);
  });
});

describe('repoBoardPrompt', () => {
  it('asks for JSON and carries the digest', () => {
    const prompt = repoBoardPrompt('## Files\nsrc/');
    expect(prompt).toContain('{"epics": [');
    expect(prompt.endsWith('## Files\nsrc/')).toBe(true);
  });
});

describe('parseRepoBoard', () => {
  it('reads epics and stories, dropping untitled ones', () => {
    const answer = 'Here you go:\n' + JSON.stringify({ epics: [
      { title: 'Tests', stories: [{ title: 'Cover login', userStory: 'test login', acceptanceCriteria: ['passes', ''] }, { userStory: 'no title' }] },
      { title: '', stories: [{ title: 'orphan' }] },
      { title: 'Empty', stories: [] },
    ] });
    expect(parseRepoBoard(answer)).toEqual([
      { title: 'Tests', stories: [{ title: 'Cover login', userStory: 'test login', acceptanceCriteria: ['passes'] }] },
    ]);
  });

  it('caps the total number of stories', () => {
    const stories = Array.from({ length: 10 }, (_, i) => ({ title: `S${i}` }));
    const parsed = parseRepoBoard(JSON.stringify({ epics: [{ title: 'A', stories }, { title: 'B', stories }] }));
    expect(parsed.flatMap(e => e.stories)).toHaveLength(MAX_STORIES);
  });

  it('returns nothing for an answer without JSON', () => {
    expect(parseRepoBoard('Sorry, I cannot help.')).toEqual([]);
  });
});

describe('previewLines', () => {
  it('lists each epic with its stories', () => {
    expect(previewLines([{ title: 'A', stories: [{ title: 'one', acceptanceCriteria: [] }] }])).toBe('A\n  • one');
  });
});

describe('createBoard', () => {
  it('creates each epic and its stories ready for dev', async () => {
    const epics: Array<{ id: string; title?: string; status?: string; stories: Array<Record<string, unknown>> }> = [];
    const store = {
      getState: () => ({ epics }),
      createEpic: () => { const e = { id: `EPIC-${epics.length + 1}`, stories: [] }; epics.push(e); return e; },
      createStory: (epicId: string) => { const e = epics.find(x => x.id === epicId)!; const s = { id: `${epicId}-S${e.stories.length + 1}` }; e.stories.push(s); return s; },
      updateArtifact: async (type: string, id: string, changes: Record<string, unknown>) => {
        Object.assign(type === 'epic' ? epics.find(e => e.id === id)! : epics.flatMap(e => e.stories).find(s => s.id === id)!, changes);
      },
    } as unknown as CardStore;
    const ids = await createBoard(store, [
      { title: 'Tests', stories: [{ title: 'Cover login', userStory: 'test login', acceptanceCriteria: ['passes'] }] },
      { title: 'Docs', stories: [{ title: 'Write setup guide', acceptanceCriteria: [] }] },
    ]);
    expect(ids).toEqual(['EPIC-1-S1', 'EPIC-2-S1']);
    expect(epics.map(e => e.title)).toEqual(['Tests', 'Docs']);
    expect(epics[0].stories[0]).toMatchObject({
      title: 'Cover login', status: 'ready-for-dev',
      userStory: { asA: 'developer', iWant: 'test login', soThat: '' },
      acceptanceCriteria: [{ id: 'AC-1', criterion: 'passes' }],
    });
  });
});
