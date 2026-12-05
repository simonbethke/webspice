// GUI evidence (Task 36): serves `sym/` with a CORS header so the
// app page (localhost:8080) can load the `.asy` files for the fake
// Directory-Handle. Only for screenshot sessions, not committed.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'sym');
const PORT = 8181;

http
  .createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (url === '/') {
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('ok');
      return;
    }
    const file = path.join(ROOT, url);
    const rel = path.relative(ROOT, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end(data);
    });
  })
  .listen(PORT, () => console.log('sym mirror on ' + PORT));
