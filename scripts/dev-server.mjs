/**
 * Servidor local SÓ PARA ESTA FASE DE TESTES — não é o `vercel dev` real
 * (evitado de propósito: exigiria autenticar/linkar uma conta Vercel, algo
 * vedado nesta fase). Serve os arquivos estáticos do site e roteia /api/*
 * para os handlers já compilados em dist/ (ver `npm run build`), com um
 * shim mínimo de VercelRequest/VercelResponse. Uso local, nunca implantado.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(scriptsDir);

if (existsSync(path.join(root, '.env.local'))) {
  process.loadEnvFile(path.join(root, '.env.local'));
}
const PORT = Number(process.env.PORT ?? 3000);

const routes = {
  '/api/services': '../dist/services.js',
  '/api/barbers': '../dist/barbers.js',
  '/api/availability': '../dist/availability.js',
  '/api/appointments': '../dist/appointments/index.js',
  '/api/appointments/cancel': '../dist/appointments/cancel.js',
  '/api/appointments/reschedule': '../dist/appointments/reschedule.js',
  '/api/appointments/lookup': '../dist/appointments/lookup.js',
  '/api/admin/appointments': '../dist/admin/appointments.js',
  '/api/admin/services': '../dist/admin/services.js',
  '/api/admin/barbers': '../dist/admin/barbers.js',
  '/api/admin/availability': '../dist/admin/availability.js',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain',
};

function enhance(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (body) => {
    res.end(body);
  };
  return res;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  enhance(res);

  if (url.pathname.startsWith('/api/')) {
    const modulePath = routes[url.pathname];
    if (!modulePath) {
      res.status(404).send('not found');
      return;
    }
    try {
      const mod = await import(new URL(modulePath, import.meta.url));
      req.query = Object.fromEntries(url.searchParams.entries());
      req.body = await readJsonBody(req);
      await mod.default(req, res);
    } catch (err) {
      console.error('dev-server handler error:', err);
      if (!res.writableEnded) res.status(500).send('internal error');
    }
    return;
  }

  const relativePath = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\//, '');
  const filePath = path.join(root, relativePath);
  if (!filePath.startsWith(root)) {
    res.status(400).send('bad request');
    return;
  }

  try {
    const data = await readFile(filePath);
    res.setHeader('Content-Type', MIME[path.extname(filePath)] ?? 'application/octet-stream');
    res.status(200).send(data);
  } catch {
    res.status(404).send('not found');
  }
});

server.listen(PORT, () => {
  console.log(`Servidor local de teste (site + /api) em http://localhost:${PORT}`);
});
