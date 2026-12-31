import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dispatch, type ApiDeps, type ApiResult } from './dispatch.js';

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > maxBytes) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createApiServer(deps: ApiDeps) {
  return createServer((req, res) => {
    void handle(deps, req, res);
  });
}

async function handle(deps: ApiDeps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let result: ApiResult;
  try {
    const body = await readBody(req, (deps.maxBytes ?? 1_000_000) + 1);
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      headers[key] = Array.isArray(value) ? value[0] : value;
    }
    result = await dispatch(deps, {
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      headers,
      body,
      remote: req.socket.remoteAddress ?? 'unknown',
    });
  } catch (error) {
    deps.logger?.error(
      { err: error instanceof Error ? error.message : 'unknown error' },
      'request failed',
    );
    result = {
      status: error instanceof Error && error.message === 'body too large' ? 413 : 503,
      body:
        error instanceof Error && error.message === 'body too large'
          ? 'body too large'
          : 'unavailable',
      contentType: 'text/plain',
    };
  }
  res.writeHead(result.status, { 'content-type': result.contentType });
  res.end(result.body);
}

export function listen(
  deps: ApiDeps,
  port: number,
): Promise<{ close: () => Promise<void>; port: number }> {
  const server = createApiServer(deps);
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const bound = typeof address === 'object' && address ? address.port : port;
      resolve({
        port: bound,
        close: () =>
          new Promise((done, reject) => {
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}
