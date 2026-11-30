import { describe, it, expect } from 'vitest';
import { buildThread } from './thread-model';
import { threadMarkdown } from './thread-export';
import type { Artifact } from '../../types';

const art = (id: string, type: Artifact['type'], parentId?: string, extra: Partial<Artifact> = {}): Artifact => ({
  id, type, title: `Title ${id}`, parentId, description: '', status: 'draft', position: { x: 0, y: 0 }, size: { width: 0, height: 0 },
  dependencies: [], metadata: {}, ...extra,
});

describe('threadMarkdown', () => {
  it('writes the card, its proof, checklists, relations, gaps and next step', () => {
    const items = [
      art('E-1', 'epic'),
      art('S-1', 'story', 'E-1', { status: 'done' }),
      art('S-2', 'story', 'E-1', {
        status: 'in-progress', description: 'Teams see changes live.', dependencies: ['S-1'],
        tests: { passed: 1, failed: 1, total: 2, failing: [{ id: 'TC-7', title: 'Drag' }], flaky: ['TC-7'] },
        untestedAcs: ['AC-2'],
        dod: [{ id: 'D-1', item: 'Reviewed', required: true, confirmed: true }],
        validation: { errors: 0, warnings: 1, messages: ['AC-2 has no test case'] },
        nextUp: { rank: 1, step: 'fix', role: 'developer' },
        metadata: { acceptanceCriteria: [{ id: 'AC-1', criterion: 'Moves', status: 'verified' }, { id: 'AC-2', criterion: 'Keeps order' }] } as Artifact['metadata'],
      }),
    ];
    const md = threadMarkdown(buildThread(items, 'S-2')!);
    expect(md).toContain('## S-2: Title S-2');
    expect(md).toContain('**Status:** in-progress · **Path:** E-1');
    expect(md).toContain('Teams see changes live.');
    expect(md).toContain('- Tests: 1 of 2 passing, 1 failing (1 flaky)');
    expect(md).toContain('- [x] AC-1 Moves');
    expect(md).toContain('- [ ] AC-2 Keeps order _(no test)_');
    expect(md).toContain('- [x] Reviewed');
    expect(md).toContain('### Depends on\n\n- S-1 — Title S-1 (done)');
    expect(md).toContain('- TC-7 fails: Drag');
    expect(md).toContain('**Next up:** fix (developer)');
  });
});
