import http from 'node:http';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { AddressInfo } from 'node:net';

/**
 * Servidor HTTP local em memória para testes de integração que precisam
 * bater nos endpoints de verdade (não só chamar a função SQL direto) — ver
 * docs/TESTING.md. Importa os handlers reais de api/*.ts (não uma cópia),
 * então qualquer regressão neles é pega aqui.
 */
const routes: Record<string, () => Promise<{ default: (req: VercelRequest, res: VercelResponse) => unknown }>> = {
  '/api/services': () => import('../../api/services.js'),
  '/api/barbers': () => import('../../api/barbers.js'),
  '/api/availability': () => import('../../api/availability.js'),
  '/api/appointments': () => import('../../api/appointments/index.js'),
  '/api/appointments/cancel': () => import('../../api/appointments/cancel.js'),
  '/api/appointments/reschedule': () => import('../../api/appointments/reschedule.js'),
  '/api/appointments/lookup': () => import('../../api/appointments/lookup.js'),
  '/api/admin/appointments': () => import('../../api/admin/appointments.js'),
  '/api/admin/services': () => import('../../api/admin/services.js'),
  '/api/admin/barbers': () => import('../../api/admin/barbers.js'),
  '/api/admin/availability': () => import('../../api/admin/availability.js'),
};

function enhance(res: http.ServerResponse): VercelResponse {
  const r = res as unknown as VercelResponse;
  r.status = (code: number) => {
    res.statusCode = code;
    return r;
  };
  r.send = (body: unknown) => {
    res.end(body as string);
  };
  return r;
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

export interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const vercelRes = enhance(res);

    const loader = routes[url.pathname];
    if (!loader) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }

    try {
      const mod = await loader();
      (req as unknown as VercelRequest).query = Object.fromEntries(url.searchParams.entries());
      (req as unknown as VercelRequest).body = await readJsonBody(req);
      await mod.default(req as unknown as VercelRequest, vercelRes);
    } catch (err) {
      console.error('test-server handler error:', err);
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.end('internal error');
      }
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
