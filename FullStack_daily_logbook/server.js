const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT || '8085', 10);
const DATA_FILE = path.join(__dirname, 'logbook_data.json');
const DATA_JS = path.join(__dirname, 'data.js');
const BACKUP_FILE = path.join(__dirname, 'logbook_data.bak');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  // CORS & Preflight headers for cross-origin or local file:/// resilience
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const [reqPath] = req.url.split('?');

  // REST API: GET /api/data
  if (reqPath === '/api/data' && req.method === 'GET') {
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(raw);
        return;
      } catch (err) {
        console.error('Error reading primary data file, attempting backup:', err);
        if (fs.existsSync(BACKUP_FILE)) {
          try {
            const rawBak = fs.readFileSync(BACKUP_FILE, 'utf8');
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(rawBak);
            return;
          } catch (bakErr) {
            console.error('Error reading backup file:', bakErr);
          }
        }
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ details: {}, rows: [] }));
    return;
  }

  // REST API: POST /api/save (Dual-sync server persistence)
  if (reqPath === '/api/save' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) { // 10MB safety threshold
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);

        // Safe atomic write with backup preservation
        if (fs.existsSync(DATA_FILE)) {
          try {
            fs.copyFileSync(DATA_FILE, BACKUP_FILE);
          } catch (bakErr) {
            console.warn('Backup copy skipped:', bakErr.message);
          }
        }

        const formattedJson = JSON.stringify(parsed, null, 2);
        fs.writeFileSync(DATA_FILE, formattedJson, 'utf8');
        fs.writeFileSync(DATA_JS, 'window.INITIAL_LOGBOOK_DATA = ' + formattedJson + ';\n', 'utf8');

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          success: true,
          message: 'Saved to disk and data.js successfully',
          timestamp: new Date().toISOString()
        }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid JSON payload', message: err.message }));
      }
    });
    return;
  }

  // REST API: GET /api/export (Download server backup)
  if (reqPath === '/api/export' && req.method === 'GET') {
    if (fs.existsSync(DATA_FILE)) {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="internship_logbook_server_backup.json"'
      });
      fs.createReadStream(DATA_FILE).pipe(res);
      return;
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('No saved data on server yet.');
      return;
    }
  }

  // Static File Serving
  let safeReqPath = decodeURI(reqPath);
  if (safeReqPath === '/' || safeReqPath === '') safeReqPath = '/index.html';

  const relPath = safeReqPath.replace(/^\/+/, '');
  const safePath = path.normalize(relPath).replace(/^(\.\.[\/\\])+/, '');
  const filePath = path.join(__dirname, safePath);

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + safeReqPath);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`🚀 Server running at: http://localhost:${PORT}/`);
  console.log(`📁 Persistent storage path: ${DATA_FILE}`);
  console.log(`📄 Embedded script sync: ${DATA_JS}`);
  console.log(`====================================================`);
});
