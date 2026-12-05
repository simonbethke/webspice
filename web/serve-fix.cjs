// GUI evidence (Bugfix 2026-12-04, Basename-Lookup): serves
// `web/webspice-symbols/` (CORS) + repo-root files (Lumex.asc) for the
// fake Directory-Handle and the `.asc` upload in the browser session.
// Only for screenshot sessions, not committed (same pattern as
// serve-sym.cjs).
const http = require('http');
const fs = require('fs');
const path = require('path');

const SYM_ROOT = path.join(__dirname, 'webspice-symbols');
const ROOT = path.join(__dirname, '..');
const PORT = 8182;

http
  .createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (url === '/symlist') {
      const names = fs
        .readdirSync(SYM_ROOT)
        .filter((f) => f.toLowerCase().endsWith('.asy'));
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(names));
      return;
    }
    let root;
    let rest;
    if (url.startsWith('/sym/')) {
      root = SYM_ROOT;
      rest = url.slice('/sym/'.length);
    } else if (url.startsWith('/root/')) {
      root = ROOT;
      rest = url.slice('/root/'.length);
    } else {
      res.writeHead(404, cors);
      res.end();
      return;
    }
    const file = path.join(root, rest);
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403, cors);
      res.end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, cors);
        res.end();
        return;
      }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/octet-stream' });
      res.end(data);
    });
  })
  .listen(PORT, () => {
    console.log('serve-fix listening on http://localhost:' + PORT);
  });
