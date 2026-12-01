// A tiny stand-in for Jira Cloud's REST API, for the smoke run (--jira).
// Two stories in project PROJ and an epic PROJ-9 with no children; records every
// request so the run can check what the extension sent. Behaves like Jira Cloud
// where it has bitten real sites: the classic "Epic Link" field is gone (400),
// statuses use the default "To Do" wording, and the first comment is rate-limited
// (429 with Retry-After). Never used against a real Jira.
import http from 'http';

export function startFakeJira() {
  const requests = [];
  let commentRateLimited = false;
  const issue = (key, summary, status, extra = {}) => ({ id: key.replace(/\D/g, ''), key, fields: { summary, status: { name: status }, issuetype: { name: 'Story' }, ...extra } });
  const issues = { 'PROJ-1': issue('PROJ-1', 'Refund an order', 'In Review'), 'PROJ-2': issue('PROJ-2', 'Export orders', 'To Do') };
  const search = (jql) => {
    if (/"Epic Link"/.test(jql)) return [400, { errorMessages: ["Field 'Epic Link' does not exist or you do not have permission to view it."] }];
    const parent = /parent = "([^"]+)"/.exec(jql);
    const found = Object.values(issues).filter(i => !parent || i.fields.parent?.key === parent[1]);
    return [200, { issues: found, isLast: true }];
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, auth: !!req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      const send = (status, json, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(json)); };
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/rest/api/3/search/jql') return send(...search(url.searchParams.get('jql') ?? ''));
      const m = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)(\/comment)?$/.exec(url.pathname);
      if (m && !m[2] && req.method === 'GET') return issues[m[1]] ? send(200, issues[m[1]]) : send(404, {});
      if (m && m[2] && req.method === 'POST') {
        if (!commentRateLimited) { commentRateLimited = true; return send(429, { errorMessages: ['Rate limit exceeded.'] }, { 'Retry-After': '1' }); }
        return send(201, { id: String(10000 + requests.length) });
      }
      send(404, { errorMessages: ['not in the fake'] });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close(),
  })));
}
