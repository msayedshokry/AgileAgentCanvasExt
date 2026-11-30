import * as fs from 'fs';
import * as path from 'path';
import { createLogger } from '../../utils/logger';
import { ArchIndex, GraphCommunity, GraphJson } from './graph-types';
import { errMsg } from '../../utils/error';

const logger = createLogger('graph-loader');

interface LoaderCache {
    mtime: number;
    graph: GraphJson;
    communities: GraphCommunity[];
    report: string;
}

const _cache = new Map<string, LoaderCache>();

function graphJsonPath(workspaceRoot: string) {
    return path.join(workspaceRoot, 'graphify-out', 'graph.json');
}

function graphReportPath(workspaceRoot: string) {
    return path.join(workspaceRoot, 'graphify-out', 'GRAPH_REPORT.md');
}

// ─── Graph JSON loader ───────────────────────────────────────────────────────

/**
 * Load and parse graph.json, with mtime-based caching.
 * Returns null if the file does not exist.
 */
export function loadGraph(workspaceRoot: string): GraphJson | null {
    const jsonPath = graphJsonPath(workspaceRoot);
    if (!fs.existsSync(jsonPath)) { return null; }

    try {
        const stat = fs.statSync(jsonPath);
        const mtime = stat.mtimeMs;
        const cached = _cache.get(workspaceRoot);
        if (cached && cached.mtime === mtime) {
            return cached.graph;
        }

        const raw = fs.readFileSync(jsonPath, 'utf-8');
        const parsed = JSON.parse(raw) as GraphJson & { links?: GraphJson['edges'] };
        // graphify writes networkx node-link JSON: relationships are "links".
        const graph: GraphJson = parsed.edges ? parsed : { ...parsed, edges: parsed.links ?? [] };
        const communities = extractCommunities(graph);

        _cache.set(workspaceRoot, { mtime, graph, communities, report: '' });
        logger.info(`Loaded graph.json (${graph.nodes?.length ?? 0} nodes, ${graph.edges?.length ?? 0} edges)`);
        return graph;
    } catch (err: unknown) {
        logger.error('Failed to load graph.json:', errMsg(err));
        return null;
    }
}

// ─── Community extraction ────────────────────────────────────────────────────

/**
 * Extract CodeCommunity objects from graph.json.
 * Returns an empty array if the graph has no community data.
 */
export function loadCommunities(workspaceRoot: string): GraphCommunity[] {
    const cached = _cache.get(workspaceRoot);
    if (cached) { return cached.communities; }

    // loadGraph will parse, extract communities, and populate the cache
    const graph = loadGraph(workspaceRoot);
    if (!graph) { return []; }
    // Return from cache — loadGraph already ran extractCommunities and stored it
    return _cache.get(workspaceRoot)?.communities ?? [];
}

interface CommunityMembers {
    label?: string;
    nodes: string[];
}

/**
 * Each community's name and node ids. graphify (0.9.x) writes the community
 * on every node (`community`, `community_name`); older graphs carried a
 * top-level `communities` map, which wins when present.
 */
function communityMembers(graph: GraphJson): Map<string, CommunityMembers> {
    const members = new Map<string, CommunityMembers>();
    if (graph.communities) {
        for (const [id, meta] of Object.entries(graph.communities)) {
            members.set(id, { label: meta.label, nodes: meta.nodes ?? [] });
        }
        return members;
    }
    for (const node of graph.nodes ?? []) {
        if (node.community === undefined || node.community === null) { continue; }
        const id = String(node.community);
        const entry = members.get(id) ?? { label: node.community_name, nodes: [] };
        members.set(id, { label: entry.label ?? node.community_name, nodes: [...entry.nodes, node.id] });
    }
    return new Map([...members.entries()].sort(([a], [b]) => Number(a) - Number(b) || a.localeCompare(b)));
}

function extractCommunities(graph: GraphJson): GraphCommunity[] {
    const members = communityMembers(graph);
    if (members.size === 0) { return []; }

    const nodeToComm = new Map<string, string>();
    for (const [id, meta] of members) {
        for (const nid of meta.nodes) { nodeToComm.set(nid, id); }
    }

    // Files per community: graphify writes source_file; older graphs used file.
    const communityFiles = new Map<string, Set<string>>();
    for (const node of graph.nodes ?? []) {
        const commId = nodeToComm.get(node.id);
        const file = node.source_file ?? node.file;
        if (commId === undefined || !file) { continue; }
        const files = communityFiles.get(commId) ?? new Set<string>();
        files.add(file);
        communityFiles.set(commId, files);
    }

    // One pass over the edges for every community: node degrees, and which
    // communities touch which. (Per-community scans took 24 s on a 39k-node graph.)
    const degree = new Map<string, number>();
    const neighbors = new Map<string, Set<string>>();
    const link = (from: string | undefined, to: string | undefined) => {
        if (from === undefined || to === undefined || from === to) { return; }
        const set = neighbors.get(from) ?? new Set<string>();
        set.add(to);
        neighbors.set(from, set);
    };
    for (const edge of graph.edges ?? []) {
        degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
        degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
        const sourceComm = nodeToComm.get(edge.source);
        const targetComm = nodeToComm.get(edge.target);
        link(sourceComm, targetComm);
        link(targetComm, sourceComm);
    }
    const labelOf = new Map((graph.nodes ?? []).map((n) => [n.id, n.label ?? n.id]));

    return [...members.entries()].map(([commId, meta]) => ({
        kind: 'code-community' as const,
        id: `comm-${commId}`,   // canonical form: "comm-3"
        label: meta.label || `Community ${commId}`,
        // God nodes = the community's most connected nodes
        godNodes: topByDegree(meta.nodes, degree, GOD_NODES_PER_COMMUNITY).map((id) => labelOf.get(id) ?? id),
        files: [...(communityFiles.get(commId) ?? [])].sort(),
        size: meta.nodes.length,
        // Neighbours = other communities connected to this one
        neighbors: [...(neighbors.get(commId) ?? [])],
    }));
}

const GOD_NODES_PER_COMMUNITY = 5;

/** The `topN` ids with the most edges (ids without edges are left out). */
function topByDegree(ids: readonly string[], degree: ReadonlyMap<string, number>, topN: number): string[] {
    return ids
        .filter((id) => (degree.get(id) ?? 0) > 0)
        .sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0))
        .slice(0, topN);
}

// ─── Report reader ───────────────────────────────────────────────────────────

/**
 * Read GRAPH_REPORT.md as a string.  Cached per workspace root.
 * Returns null if the file does not exist.
 */
export function loadReport(workspaceRoot: string): string | null {
    const reportPath = graphReportPath(workspaceRoot);
    if (!fs.existsSync(reportPath)) { return null; }

    try {
        return fs.readFileSync(reportPath, 'utf-8');
    } catch (err: unknown) {
        logger.error('Failed to read GRAPH_REPORT.md:', errMsg(err));
        return null;
    }
}

/** Invalidate the loader cache when graphify-out changes. */
export function invalidateLoaderCache(workspaceRoot: string): void {
    _cache.delete(workspaceRoot);
}

// ─── Architecture Index loaders ───────────────────────────────────────────────

const _archCache = new Map<string, { mtime: number; index: ArchIndex }>();

function archIndexJsonPath(workspaceRoot: string) {
    return path.join(workspaceRoot, 'graphify-out', 'ARCH_INDEX.json');
}

function archIndexMdPath(workspaceRoot: string) {
    return path.join(workspaceRoot, 'graphify-out', 'ARCH_INDEX.md');
}

/**
 * Load and parse ARCH_INDEX.json with mtime-based caching.
 * Returns null if neither file exists.
 */
export function loadArchIndex(workspaceRoot: string): ArchIndex | null {
    const jsonPath = archIndexJsonPath(workspaceRoot);
    if (!fs.existsSync(jsonPath)) { return null; }

    try {
        const stat = fs.statSync(jsonPath);
        const mtime = stat.mtimeMs;
        const cached = _archCache.get(workspaceRoot);
        if (cached && cached.mtime === mtime) { return cached.index; }

        const raw = fs.readFileSync(jsonPath, 'utf-8');
        const index: ArchIndex = JSON.parse(raw);
        _archCache.set(workspaceRoot, { mtime, index });
        logger.info(`Loaded ARCH_INDEX.json (${index.stats?.communities ?? '?'} communities)`);
        return index;
    } catch (err: unknown) {
        logger.error('Failed to load ARCH_INDEX.json:', errMsg(err));
        return null;
    }
}

/**
 * Read ARCH_INDEX.md as a raw string for direct system-prompt injection.
 * Returns null if the file does not exist.
 */
export function loadArchIndexMarkdown(workspaceRoot: string): string | null {
    const mdPath = archIndexMdPath(workspaceRoot);
    if (!fs.existsSync(mdPath)) { return null; }

    try {
        return fs.readFileSync(mdPath, 'utf-8');
    } catch (err: unknown) {
        logger.error('Failed to read ARCH_INDEX.md:', errMsg(err));
        return null;
    }
}

/** Invalidate the arch-index cache when graphify-out changes. */
export function invalidateArchIndexCache(workspaceRoot: string): void {
    _archCache.delete(workspaceRoot);
}
