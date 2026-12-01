// ─── Unit tests: Jira client retries on rate limits ─────────────────────────

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';

vi.mock('vscode', () => ({}));
vi.mock('../utils/logger', () => ({ createLogger: () => ({ debug: () => undefined, info: () => undefined, warn: () => undefined }) }));

import { JiraClient, JiraClientError } from './jira-client';

let server: http.Server | null = null;

/** A server that answers each request with the next of `replies` (the last one repeats). */
async function serve(replies: Array<{ status: number; headers?: Record<string, string>; body?: string }>): Promise<{ client: JiraClient; hits: () => number }> {
  let count = 0;
  server = http.createServer((_req, res) => {
    const reply = replies[Math.min(count, replies.length - 1)];
    count++;
    res.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
    res.end(reply.body ?? '');
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const client = new JiraClient({ baseUrl: `http://127.0.0.1:${port}`, email: 'a@b.c', apiToken: 't', projectKey: 'P' } as never);
  return { client, hits: () => count };
}

afterEach(async () => {
  await new Promise<void>(r => (server ? server.close(() => r()) : r()));
  server = null;
});

const me = JSON.stringify({ displayName: 'Ann', emailAddress: 'a@b.c' });

describe('JiraClient rate limits', () => {
  it('retries after a 429, waiting as Retry-After says, then succeeds', async () => {
    const { client, hits } = await serve([{ status: 429, headers: { 'Retry-After': '0' } }, { status: 200, body: me }]);
    await expect(client.testConnection()).resolves.toEqual({ displayName: 'Ann', email: 'a@b.c' });
    expect(hits()).toBe(2);
  });

  it('gives up with the rate-limit error after three retries', async () => {
    const { client, hits } = await serve([{ status: 429, headers: { 'Retry-After': '0' } }]);
    const err = await (client as unknown as { request: (p: string) => Promise<unknown> }).request('/rest/api/3/myself').catch(e => e);
    expect(err).toBeInstanceOf(JiraClientError);
    expect((err as JiraClientError).statusCode).toBe(429);
    expect(hits()).toBe(4);
  });

  it('does not retry other errors', async () => {
    const { client, hits } = await serve([{ status: 500, body: 'boom' }]);
    const err = await (client as unknown as { request: (p: string) => Promise<unknown> }).request('/rest/api/3/myself').catch(e => e);
    expect((err as JiraClientError).statusCode).toBe(500);
    expect(hits()).toBe(1);
  });
});

describe('JiraClient stories of an epic', () => {
  it('returns no stories when the epic has none and the classic Epic Link field is gone', async () => {
    const { client, hits } = await serve([
      { status: 200, body: JSON.stringify({ issues: [], isLast: true }) },
      { status: 400, body: JSON.stringify({ errorMessages: ["Field 'Epic Link' does not exist"] }) },
    ]);
    await expect(client.fetchStoriesForEpic('P-1', 'P')).resolves.toEqual([]);
    expect(hits()).toBe(2);
  });

  it('quotes keys safely in JQL', async () => {
    let jql = '';
    const { client } = await serve([{ status: 200, body: JSON.stringify({ issues: [], isLast: true }) }]);
    server!.removeAllListeners('request');
    server!.on('request', (req, res) => {
      jql = new URL(req.url ?? '', 'http://x').searchParams.get('jql') ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ issues: [], isLast: true }));
    });
    await client.fetchEpics('P" OR project = "Q');
    expect(jql).toBe('project = "P\\" OR project = \\"Q" AND issuetype = Epic ORDER BY created DESC');
  });
});
