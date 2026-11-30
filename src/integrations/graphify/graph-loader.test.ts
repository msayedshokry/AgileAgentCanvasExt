import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadGraph, loadCommunities } from './graph-loader';

const dirs: string[] = [];
function workspaceWith(graph: unknown): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-'));
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'graphify-out'));
  fs.writeFileSync(path.join(root, 'graphify-out', 'graph.json'), JSON.stringify(graph));
  return root;
}

afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('loadGraph', () => {
  it('reads relationships graphify writes as "links"', () => {
    const root = workspaceWith({
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      links: [{ source: 'a', target: 'b', relation: 'calls' }],
    });
    expect(loadGraph(root)?.edges).toEqual([{ source: 'a', target: 'b', relation: 'calls' }]);
  });

  it('still reads graphs that use "edges"', () => {
    const root = workspaceWith({ nodes: [{ id: 'a' }], edges: [{ source: 'a', target: 'a' }] });
    expect(loadGraph(root)?.edges).toHaveLength(1);
  });
});

describe('loadCommunities', () => {
  // The shape graphify 0.9.121–0.9.124 writes: the community is on each node,
  // with its name, and the file is source_file. There is no top-level map.
  const graphify09 = {
    directed: true, multigraph: false, graph: { schema_version: 2 },
    nodes: [
      { id: 'loader', label: 'graph-loader.ts', community: 0, community_name: 'Graph loading', source_file: 'src/graph-loader.ts' },
      { id: 'load', label: 'loadGraph', community: 0, community_name: 'Graph loading', source_file: 'src/graph-loader.ts' },
      { id: 'types', label: 'GraphJson', community: 0, community_name: 'Graph loading', source_file: 'src/graph-types.ts' },
      { id: 'query', label: 'graphQuery', community: 1, community_name: 'Queries', source_file: 'src/graph-query.ts' },
      { id: 'json', label: 'json', external: true },
    ],
    links: [
      { source: 'loader', target: 'load', relation: 'contains' },
      { source: 'load', target: 'types', relation: 'uses' },
      { source: 'loader', target: 'types', relation: 'imports' },
      { source: 'query', target: 'load', relation: 'calls' },
    ],
  };

  it("builds communities from each node's community, name and source_file (graphify 0.9)", () => {
    const communities = loadCommunities(workspaceWith(graphify09));
    expect(communities.map(c => [c.id, c.label, c.size, c.files])).toEqual([
      ['comm-0', 'Graph loading', 3, ['src/graph-loader.ts', 'src/graph-types.ts']],
      ['comm-1', 'Queries', 1, ['src/graph-query.ts']],
    ]);
    expect(communities[0].godNodes[0]).toBe('loadGraph');
    expect(communities[0].neighbors).toEqual(['1']);
    expect(communities[1].neighbors).toEqual(['0']);
  });

  it('names a community without community_name "Community N"', () => {
    const root = workspaceWith({ nodes: [{ id: 'a', label: 'A', community: 4 }], links: [] });
    expect(loadCommunities(root).map(c => c.label)).toEqual(['Community 4']);
  });

  it('still reads a top-level communities map with node "file" fields', () => {
    const root = workspaceWith({
      nodes: [{ id: 'a', label: 'A', community: 3, file: 'a.ts' }, { id: 'b', label: 'B', community: 3, file: 'b.ts' }],
      edges: [{ source: 'a', target: 'b' }],
      communities: { 3: { label: 'Auth', nodes: ['a', 'b'] } },
    });
    expect(loadCommunities(root).map(c => [c.id, c.label, c.size, c.files])).toEqual([['comm-3', 'Auth', 2, ['a.ts', 'b.ts']]]);
  });

  it('returns no communities when no node has one', () => {
    expect(loadCommunities(workspaceWith({ nodes: [{ id: 'a' }], links: [] }))).toEqual([]);
  });
});
