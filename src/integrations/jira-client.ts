import * as https from 'https';
import * as http from 'http';
import { createLogger } from '../utils/logger';

const logger = createLogger('jira-client');

// ─── Configuration ───────────────────────────────────────────────────────────

export interface JiraConfig {
    /** e.g. https://mycompany.atlassian.net  (no trailing slash) */
    baseUrl: string;
    /** Atlassian account email */
    email: string;
    /** Atlassian API token */
    apiToken: string;
    /** Default project key, e.g. "PROJ" */
    projectKey?: string;
}

// ─── Jira wire types (REST API v3 response shapes) ───────────────────────────

interface JiraAdfNode {
    type: string;
    text?: string;
    content?: JiraAdfNode[];
    attrs?: Record<string, any>;
}

interface JiraIssueFields {
    summary: string;
    description?: JiraAdfNode | null;
    status: { name: string };
    priority?: { name: string } | null;
    assignee?: { displayName: string; emailAddress?: string } | null;
    issuetype: { name: string };
    parent?: { key: string; fields?: { summary?: string; issuetype?: { name: string } } } | null;
    labels?: string[];
    created: string;
    updated: string;
    // Story points — Jira stores these in a custom field; common field names:
    story_points?: number;
    customfield_10016?: number;   // most common story points field in Jira Cloud
    customfield_10028?: number;   // some boards use this
    [key: string]: any;
}

interface JiraIssueRaw {
    id: string;
    key: string;
    fields: JiraIssueFields;
}

/** Response shape for the new /rest/api/3/search/jql endpoint (cursor-based pagination) */
interface JiraSearchResponse {
    issues: JiraIssueRaw[];
    /** Cursor token for the next page. Absent/null when this is the last page. */
    nextPageToken?: string | null;
    /** True when there are no more pages. */
    isLast?: boolean;
}

// ─── Normalized output types ─────────────────────────────────────────────────

export interface JiraStory {
    key: string;
    summary: string;
    status: string;
    assignee?: string;
    description?: string;
    storyPoints?: number;
    epicKey?: string;
    priority?: string;
    labels?: string[];
}

export interface JiraEpic {
    key: string;
    summary: string;
    status: string;
    assignee?: string;
    description?: string;
    priority?: string;
    stories: JiraStory[];
}

/** A workflow transition an issue can take: its id, its name, and the status it leads to. */
export interface JiraTransition {
    id: string;
    name: string;
    to: string;
}

// ─── Error type ──────────────────────────────────────────────────────────────

export class JiraClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        /** For a 429: how long Jira asked us to wait (Retry-After), in ms. */
        public readonly retryAfterMs?: number
    ) {
        super(message);
        this.name = 'JiraClientError';
    }
}

// ─── Client ──────────────────────────────────────────────────────────────────

/** A JQL string literal: quoted, with quotes and backslashes escaped. */
function jqlString(value: string): string {
    return '"' + value.replace(/[\\"]/g, ch => '\\' + ch) + '"';
}

/** Retries after a 429 before giving up. */
const RATE_LIMIT_RETRIES = 3;
/** First wait when Jira sends no Retry-After; doubles each retry. */
const RATE_LIMIT_BASE_DELAY_MS = 1000;
/** Never wait longer than this between retries. */
const RATE_LIMIT_MAX_DELAY_MS = 30_000;

/** Retry-After in ms (seconds or an HTTP date); undefined when absent or unreadable. */
function retryAfterMs(header: string | string[] | undefined): number | undefined {
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

export class JiraClient {
    private readonly config: JiraConfig;

    constructor(config: JiraConfig) {
        this.config = config;
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private authHeader(): string {
        const credentials = `${this.config.email}:${this.config.apiToken}`;
        return 'Basic ' + Buffer.from(credentials).toString('base64');
    }

    /**
     * Make a request to the Jira REST API v3 (GET unless `method` says otherwise).
     * `apiPath` should start with `/rest/api/3/...`
     * `params` are URL query parameters; `body` is sent as JSON.
     * An empty response (204 No Content) resolves to undefined.
     */
    private async request<T>(apiPath: string, params: Record<string, string | number> = {}, send?: { method: 'POST'; body: unknown }): Promise<T> {
        // Jira Cloud rate-limits bursts (syncing many cards): a 429 means nothing was done, so wait and retry.
        for (let attempt = 0; ; attempt++) {
            try {
                return await this.requestOnce<T>(apiPath, params, send);
            } catch (err) {
                if (!(err instanceof JiraClientError) || err.statusCode !== 429 || attempt >= RATE_LIMIT_RETRIES) throw err;
                const wait = Math.min(err.retryAfterMs ?? RATE_LIMIT_BASE_DELAY_MS * 2 ** attempt, RATE_LIMIT_MAX_DELAY_MS);
                logger.debug(`[JiraClient] rate limited; retrying in ${wait} ms`);
                await new Promise(r => setTimeout(r, wait));
            }
        }
    }

    private requestOnce<T>(apiPath: string, params: Record<string, string | number> = {}, send?: { method: 'POST'; body: unknown }): Promise<T> {
        const payload = send ? JSON.stringify(send.body) : undefined;
        return new Promise((resolve, reject) => {
            const url = new URL(this.config.baseUrl + apiPath);
            for (const [k, v] of Object.entries(params)) {
                url.searchParams.set(k, String(v));
            }

            const isHttps = url.protocol === 'https:';
            const options: https.RequestOptions = {
                hostname: url.hostname,
                port: url.port || (isHttps ? 443 : 80),
                path: url.pathname + url.search,
                method: send?.method ?? 'GET',
                headers: {
                    'Authorization': this.authHeader(),
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
                }
            };

            const transport = isHttps ? https : http;
            const req = transport.request(options, (res) => {
                let body = '';
                res.on('data', (chunk) => body += chunk);
                res.on('end', () => {
                    const statusCode = res.statusCode ?? 0;
                    logger.debug(`[JiraClient] ${options.method} ${url.pathname} → ${statusCode}`);

                    if (statusCode === 401) {
                        reject(new JiraClientError(
                            'Jira authentication failed. Your API token may be invalid or expired (tokens expire after 1 year). ' +
                            'Generate a new one at https://id.atlassian.com/manage-profile/security/api-tokens',
                            401
                        ));
                        return;
                    }
                    if (statusCode === 403) {
                        reject(new JiraClientError(
                            'Access denied. Your Jira account does not have permission to view this resource. ' +
                            'Check that your email and project key are correct.',
                            403
                        ));
                        return;
                    }
                    if (statusCode === 404) {
                        reject(new JiraClientError(
                            `Resource not found (404). Check that your Jira Base URL and project key are correct. Path: ${url.pathname}`,
                            404
                        ));
                        return;
                    }
                    if (statusCode === 429) {
                        reject(new JiraClientError(
                            'Jira API rate limit reached (429). Please wait a moment and try again.',
                            429,
                            retryAfterMs(res.headers['retry-after'])
                        ));
                        return;
                    }
                    if (statusCode === 410) {
                        reject(new JiraClientError(
                            'Jira API endpoint removed (410). The old /search endpoint was deprecated. ' +
                            'Please update the extension to the latest version.',
                            410
                        ));
                        return;
                    }
                    if (statusCode < 200 || statusCode >= 300) {
                        reject(new JiraClientError(
                            `Jira API returned HTTP ${statusCode}. Response: ${body.slice(0, 200)}`,
                            statusCode
                        ));
                        return;
                    }

                    if (!body.trim()) {
                        resolve(undefined as T);
                        return;
                    }
                    try {
                        resolve(JSON.parse(body) as T);
                    } catch {
                        reject(new JiraClientError(`Failed to parse Jira API response as JSON: ${body.slice(0, 200)}`));
                    }
                });
            });

            req.on('error', (err) => {
                reject(new JiraClientError(
                    `Network error connecting to Jira (${this.config.baseUrl}): ${err.message}. ` +
                    'Check that your Base URL is correct and you have internet access.'
                ));
            });

            req.setTimeout(15000, () => {
                req.destroy();
                reject(new JiraClientError('Request to Jira timed out after 15 seconds.'));
            });

            req.end(payload);
        });
    }

    /** Add a comment (Atlassian Document Format) to an issue. Returns the new comment's id. */
    async addComment(issueKey: string, body: unknown): Promise<string> {
        if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey)) throw new JiraClientError(`Not a Jira issue key: ${issueKey}`);
        const res = await this.request<{ id?: string }>(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {}, { method: 'POST', body: { body } });
        return String(res.id ?? '');
    }

    /**
     * Paginate through all results of a JQL search using the new
     * /rest/api/3/search/jql endpoint (cursor-based pagination).
     *
     * The old /rest/api/3/search endpoint was removed (HTTP 410) in 2025.
     * The new endpoint uses nextPageToken / isLast instead of startAt / total.
     */
    private async searchAll(jql: string, fields: string): Promise<JiraIssueRaw[]> {
        const PAGE_SIZE = 100;
        const all: JiraIssueRaw[] = [];
        let nextPageToken: string | null = null;

        // eslint-disable-next-line no-constant-condition -- Intentional Jira cursor-based pagination loop; the nextPageToken check inside terminates via break
        while (true) {
            const params: Record<string, string | number> = {
                jql,
                fields,
                maxResults: PAGE_SIZE
            };
            if (nextPageToken) {
                params['nextPageToken'] = nextPageToken;
            }

            const page = await this.request<JiraSearchResponse>('/rest/api/3/search/jql', params);

            all.push(...page.issues);

            // Stop when explicitly told this is the last page, or no token for next page,
            // or we got an empty page (safety guard)
            if (page.isLast || !page.nextPageToken || page.issues.length === 0) {
                break;
            }
            nextPageToken = page.nextPageToken;
        }

        logger.debug(`[JiraClient] searchAll returned ${all.length} issues for JQL: ${jql}`);
        return all;
    }

    // ── ADF (Atlassian Document Format) → plain text ──────────────────────────

    /**
     * Recursively extract plain text from an Atlassian Document Format node.
     * ADF is the rich-text JSON format Jira Cloud uses for descriptions.
     */
    private extractPlainText(node: JiraAdfNode | null | undefined): string {
        if (!node) { return ''; }
        if (node.type === 'text' && node.text) { return node.text; }
        if (!node.content) { return ''; }
        return node.content.map(child => this.extractPlainText(child)).join('');
    }

    // ── Story points helper ───────────────────────────────────────────────────

    private getStoryPoints(fields: JiraIssueFields): number | undefined {
        // Try the most common story points custom fields in order
        const val = fields.customfield_10016 ?? fields.customfield_10028 ?? fields.story_points;
        if (val !== null && val !== undefined && typeof val === 'number') {
            return val;
        }
        return undefined;
    }

    // ── Normalizers ───────────────────────────────────────────────────────────

    private normalizeEpic(raw: JiraIssueRaw): JiraEpic {
        const f = raw.fields;
        return {
            key: raw.key,
            summary: f.summary,
            status: f.status?.name ?? 'Unknown',
            assignee: f.assignee?.displayName,
            description: this.extractPlainText(f.description) || undefined,
            priority: f.priority?.name,
            stories: []
        };
    }

    private normalizeStory(raw: JiraIssueRaw): JiraStory {
        const f = raw.fields;
        return {
            key: raw.key,
            summary: f.summary,
            status: f.status?.name ?? 'Unknown',
            assignee: f.assignee?.displayName,
            description: this.extractPlainText(f.description) || undefined,
            storyPoints: this.getStoryPoints(f),
            epicKey: f.parent?.key,
            priority: f.priority?.name,
            labels: f.labels?.length ? f.labels : undefined
        };
    }

    // ── Public API ────────────────────────────────────────────────────────────

    /**
     * Test the connection and credentials.
     * Returns the authenticated user's display name and email on success.
     */
    async testConnection(): Promise<{ displayName: string; email: string }> {
        const me = await this.request<{ displayName: string; emailAddress: string }>('/rest/api/3/myself');
        logger.debug(`[JiraClient] testConnection OK — ${me.displayName}`);
        return { displayName: me.displayName, email: me.emailAddress };
    }

    /**
     * Fetch all epics for a Jira project (without stories).
     */
    async fetchEpics(projectKey: string): Promise<JiraEpic[]> {
        const jql = `project = ${jqlString(projectKey)} AND issuetype = Epic ORDER BY created DESC`;
        const fields = 'summary,status,assignee,priority,description,labels,created,updated';
        const raws = await this.searchAll(jql, fields);
        return raws.map(r => this.normalizeEpic(r));
    }

    /**
     * Fetch all stories belonging to a specific epic.
     * Tries the modern `parent` field first (next-gen / company-managed with hierarchy),
     * then falls back to classic `"Epic Link"` for older board configurations.
     */
    async fetchStoriesForEpic(epicKey: string, projectKey: string): Promise<JiraStory[]> {
        const fields = 'summary,status,assignee,priority,description,labels,parent,customfield_10016,customfield_10028,created,updated';

        // Modern: parent = EPIC-KEY
        const modernJql = `project = ${jqlString(projectKey)} AND issuetype = Story AND parent = ${jqlString(epicKey)} ORDER BY created ASC`;
        let modernFound: JiraStory[] | null = null;
        try {
            const raws = await this.searchAll(modernJql, fields);
            modernFound = [];
            if (raws.length > 0) {
                logger.debug(`[JiraClient] fetchStoriesForEpic (modern) found ${raws.length} for ${epicKey}`);
                return raws.map(r => this.normalizeStory(r));
            }
        } catch (err) {
            logger.debug(`[JiraClient] fetchStoriesForEpic modern query failed, trying classic: ${err}`);
        }

        // Classic fallback: "Epic Link" = EPIC-KEY
        const classicJql = `project = ${jqlString(projectKey)} AND issuetype = Story AND "Epic Link" = ${jqlString(epicKey)} ORDER BY created ASC`;
        let raws: JiraIssueRaw[];
        try {
            raws = await this.searchAll(classicJql, fields);
        } catch (err) {
            // Jira Cloud retired "Epic Link": an epic with no children is simply empty.
            if (modernFound) return modernFound;
            throw err;
        }
        logger.debug(`[JiraClient] fetchStoriesForEpic (classic) found ${raws.length} for ${epicKey}`);
        return raws.map(r => this.normalizeStory(r));
    }

    /**
     * Fetch all stories in a project (all epics combined).
     */
    async fetchAllStoriesInProject(projectKey: string): Promise<JiraStory[]> {
        const jql = `project = ${jqlString(projectKey)} AND issuetype = Story ORDER BY created ASC`;
        const fields = 'summary,status,assignee,priority,description,labels,parent,customfield_10016,customfield_10028,created,updated';
        const raws = await this.searchAll(jql, fields);
        return raws.map(r => this.normalizeStory(r));
    }

    /**
     * Fetch all epics for a project, then attach their child stories.
     * This is the primary method for a full import.
     */
    async fetchEpicsWithStories(projectKey: string): Promise<JiraEpic[]> {
        logger.debug(`[JiraClient] fetchEpicsWithStories for project ${projectKey}`);

        const [epics, allStories] = await Promise.all([
            this.fetchEpics(projectKey),
            this.fetchAllStoriesInProject(projectKey)
        ]);

        // Build a map for O(1) lookup
        const epicMap = new Map<string, JiraEpic>(epics.map(e => [e.key, e]));

        for (const story of allStories) {
            if (story.epicKey && epicMap.has(story.epicKey)) {
                epicMap.get(story.epicKey)!.stories.push(story);
            }
        }

        // Stories without an epic link are attached to a synthetic "Unlinked" epic
        const unlinked = allStories.filter(s => !s.epicKey || !epicMap.has(s.epicKey));
        if (unlinked.length > 0) {
            const unlinkedEpic: JiraEpic = {
                key: '(unlinked)',
                summary: 'Stories without an epic',
                status: 'n/a',
                stories: unlinked
            };
            epics.push(unlinkedEpic);
        }

        logger.debug(`[JiraClient] fetchEpicsWithStories: ${epics.length} epics, ${allStories.length} stories`);
        return epics;
    }

    /**
     * Fetch a single Jira issue by key (e.g. PROJ-42).
     * Returns a typed object indicating whether it is an epic or a story/task,
     * plus the normalized data.  If the issue is an Epic its child stories are
     * also fetched so the result is immediately useful.
     */
    async fetchIssue(issueKey: string): Promise<
        | { kind: 'epic';  epic: JiraEpic }
        | { kind: 'story'; story: JiraStory }
        | { kind: 'other'; key: string; issueType: string; summary: string; status: string }
    > {
        const fields = 'summary,status,assignee,priority,description,labels,parent,issuetype,customfield_10016,customfield_10028,created,updated';
        const raw = await this.request<JiraIssueRaw>(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { fields });

        const issueType = raw.fields.issuetype?.name ?? '';

        if (issueType.toLowerCase() === 'epic') {
            const epic = this.normalizeEpic(raw);
            // Also fetch child stories so the result is useful immediately
            try {
                const projectKey = issueKey.replace(/-\d+$/, '');
                epic.stories = await this.fetchStoriesForEpic(issueKey, projectKey);
            } catch {
                // Non-fatal — return the epic without stories rather than failing
            }
            return { kind: 'epic', epic };
        }

        if (['story', 'subtask', 'task', 'bug'].includes(issueType.toLowerCase())) {
            return { kind: 'story', story: this.normalizeStory(raw) };
        }

        return {
            kind: 'other',
            key: raw.key,
            issueType,
            summary: raw.fields.summary,
            status: raw.fields.status?.name ?? 'Unknown'
        };
    }

    /** The issue's current status name. */
    async getIssueStatus(issueKey: string): Promise<string> {
        const raw = await this.request<JiraIssueRaw>(`/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { fields: 'status' });
        return raw.fields.status?.name ?? '';
    }

    /** The workflow transitions the issue can take now, with the status each leads to. */
    async getTransitions(issueKey: string): Promise<JiraTransition[]> {
        const res = await this.request<{ transitions?: Array<{ id: string; name: string; to?: { name?: string } }> }>(
            `/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`);
        return (res?.transitions ?? []).map(t => ({ id: String(t.id), name: t.name, to: t.to?.name ?? '' }));
    }

    /** Move the issue along one workflow transition. */
    async transitionIssue(issueKey: string, transitionId: string): Promise<void> {
        await this.request<void>(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`, {}, { method: 'POST', body: { transition: { id: transitionId } } });
    }

    /**
     * Return the config with the API token masked, safe for display.
     */
    getMaskedConfig(): Omit<JiraConfig, 'apiToken'> & { apiToken: string } {
        return {
            ...this.config,
            apiToken: this.config.apiToken ? '••••••••••••••••' : '(not set)'
        };
    }
}
