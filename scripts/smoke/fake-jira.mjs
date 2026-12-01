// A tiny stand-in for Jira Cloud's REST API, for the smoke run (--jira).
// Two stories in project PROJ; records every request so the run can check
// what the extension sent. Never used against a real Jira.
import http from 'http';

export function startFakeJira() {
  const requests = [];
  const issue = (key, summary, status) => ({ id: key.replace(/\D/g, ''), key, fields: { summary, status: { name: status }, issuetype: { name: 'Story' } } });
  const issues = { 'PROJ-1': issue('PROJ-1', 'Refund an order', 'In Review'), 'PROJ-2': issue('PROJ-2', 'Export orders', 'To Do') };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, auth: !!req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/rest/api/3/search/jql') return send(200, { issues: Object.values(issues), isLast: true });
      const m = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)(\/comment)?$/.exec(url.pathname);
      if (m && !m[2] && req.method === 'GET') return issues[m[1]] ? send(200, issues[m[1]]) : send(404, {});
      if (m && m[2] && req.method === 'POST') return send(201, { id: String(10000 + requests.length) });
      send(404, { errorMessages: ['not in the fake'] });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close(),
  })));
}
