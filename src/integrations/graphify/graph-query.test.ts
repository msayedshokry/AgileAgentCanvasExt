// graphify query / path / explain results. Outputs are trimmed from real graphify 0.9.124 runs.
import { describe, it, expect } from 'vitest';
import { toQueryResult } from './graph-query';

const run = (exitCode: number, stdout: string, stderr = '') => ({ success: exitCode === 0, exitCode, stdout, stderr });

describe('toQueryResult', () => {
  it('returns the answer of a successful run', () => {
    expect(toQueryResult(run(0, 'Shortest path (1 hops):\n  a --calls--> b\n'), 'failed')).toEqual({
      success: true, text: 'Shortest path (1 hops):\n  a --calls--> b',
    });
  });

  it('keeps the candidate list when a name is ambiguous (exit 3)', () => {
    const out = "Ambiguous: 'graph' matches 11 nodes in different files.\n  src/graph-loader.ts\n    id: src_graph_loader\n";
    expect(toQueryResult(run(3, out), 'graphify explain failed.')).toEqual({ success: true, text: out.trim() });
  });

  it('says no node matches instead of failing (exit 4)', () => {
    expect(toQueryResult(run(4, 'No matching nodes found.\n'), 'failed')).toEqual({ success: true, text: 'No matching nodes found.' });
  });

  it('reports a real failure with stderr, then stdout, then the fallback', () => {
    expect(toQueryResult(run(1, '', 'graph.json not found\n'), 'failed')).toEqual({ success: false, text: 'graph.json not found' });
    expect(toQueryResult(run(2, 'usage: graphify …\n'), 'failed')).toEqual({ success: false, text: 'usage: graphify …' });
    expect(toQueryResult(run(1, ''), 'graphify path failed.')).toEqual({ success: false, text: 'graphify path failed.' });
  });

  it('treats an empty exit 3/4 as a failure', () => {
    expect(toQueryResult(run(3, '  '), 'failed')).toEqual({ success: false, text: 'failed' });
  });
});
