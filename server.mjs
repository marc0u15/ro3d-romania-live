import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { handleApiRequest, loadDotEnv, SECURITY_HEADERS } from './server/windyProxy.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');

loadDotEnv(__dirname);

const PORT = Number.parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.glb',
  '.gltf',
  '.txt',
]);

function serveFile(req, res, filePath, isImmutableAsset) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    ext === '.html'
      ? 'no-cache'
      : isImmutableAsset || ext === '.glb'
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useGzip = COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding);

  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    Vary: 'Accept-Encoding',
  };

  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
  }

  res.writeHead(200, headers);
  if ((req.method || 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }

  const fileStream = fs.createReadStream(filePath);
  fileStream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  });

  if (useGzip) {
    const gzip = zlib.createGzip({ level: 6 });
    fileStream.pipe(gzip).pipe(res);
  } else {
    fileStream.pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const handled = await handleApiRequest(req, res, __dirname);
    if (handled) return;

    const method = (req.method || 'GET').toUpperCase();
    if (!req.url || (method !== 'GET' && method !== 'HEAD')) {
      res.writeHead(405, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        Allow: 'GET, HEAD',
      });
      res.end('Method Not Allowed');
      return;
    }

    const parsed = new URL(req.url, 'http://localhost');
    let reqPath;
    try {
      reqPath = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (reqPath === '/') reqPath = '/index.html';

    // Strict path-traversal guard keeping all static file access inside DIST_DIR
    const safeRelative = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const resolvedPath = path.resolve(DIST_DIR, `.${safeRelative.startsWith(path.sep) ? '' : path.sep}${safeRelative}`);
    const distPrefix = DIST_DIR.endsWith(path.sep) ? DIST_DIR : `${DIST_DIR}${path.sep}`;
    if (resolvedPath !== DIST_DIR && !resolvedPath.startsWith(distPrefix)) {
      res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
      const isImmutable = reqPath.startsWith('/assets/');
      serveFile(req, res, resolvedPath, isImmutable);
      return;
    }

    // SPA fallback for client routes (only if not requesting an asset with extension)
    if (!path.extname(reqPath)) {
      const indexFile = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(indexFile)) {
        serveFile(req, res, indexFile, false);
        return;
      }
    }

    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch {
    if (!res.headersSent) {
      res.writeHead(500, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
      });
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    }
  }
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  console.log(`RO3D // România Live server listening on http://${displayHost}:${PORT}`);
});

function gracefulShutdown(signal) {
  console.log(`Received ${signal}, shutting down RO3D server cleanly...`);
  server.close(() => {
    process.exit(0);
  });
  // Safety net if keep-alive connections linger beyond Cloud Run's grace window
  const forceTimer = setTimeout(() => process.exit(1), 8000);
  if (typeof forceTimer.unref === 'function') {
    forceTimer.unref();
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
