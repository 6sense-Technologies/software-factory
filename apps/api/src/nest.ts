import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import 'reflect-metadata';
import { All, Controller, Get, Module, Post, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { formatDoctor, runDoctor } from '@factory/core';
import { dispatch, type ApiDeps } from './dispatch.js';

let active: ApiDeps | undefined;
let webRoot: string | undefined;

function current(): ApiDeps {
  if (!active) throw new Error('api dependencies are not configured');
  return active;
}

function wantsHtml(req: Request): boolean {
  if (req.headers.authorization) return false;
  const accept = req.headers.accept ?? '';
  return accept.includes('text/html');
}

function spaIndex(): string | null {
  if (!webRoot) return null;
  const index = path.join(webRoot, 'index.html');
  return existsSync(index) ? index : null;
}

function isSpaPath(url: string): boolean {
  const pathname = new URL(url, 'http://factory.local').pathname;
  if (
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/projects' ||
    pathname === '/metrics'
  ) {
    return true;
  }
  if (pathname === '/runs' || /^\/runs\/[^/]+$/.test(pathname)) return true;
  return false;
}

async function send(
  res: Response,
  method: string,
  url: string,
  req: RawBodyRequest<Request>,
): Promise<void> {
  if (method === 'GET' && wantsHtml(req) && isSpaPath(url)) {
    const index = spaIndex();
    if (index) {
      res.status(200).type('html').send(readFileSync(index, 'utf8'));
      return;
    }
  }
  const body = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    headers[key] = Array.isArray(value) ? value[0] : value;
  }
  const result = await dispatch(current(), {
    method,
    url,
    headers,
    body,
    remote: req.ip ?? 'nest',
  });
  if (result.status === 404 && method === 'GET' && wantsHtml(req)) {
    const index = spaIndex();
    if (index) {
      res.status(200).type('html').send(readFileSync(index, 'utf8'));
      return;
    }
  }
  res.status(result.status).type(result.contentType).send(result.body);
}

@Controller()
class FactoryController {
  @Get('healthz')
  async health(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/healthz', req);
  }

  @Get('metrics')
  async metrics(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/metrics', req);
  }

  @Get('overview')
  async overview(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/overview', req);
  }

  @Get('projects')
  async projects(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/projects', req);
  }

  @Get('issues/:key')
  async issue(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', req.originalUrl, req);
  }

  @Get('runs')
  async runs(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', req.originalUrl, req);
  }

  @Get('runs/:id')
  async run(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', req.originalUrl, req);
  }

  @Get('runs/:id/artifacts/:artifactId')
  async artifact(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', req.originalUrl, req);
  }

  @Post('runs/:id/cancel')
  async cancel(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', req.originalUrl, req);
  }

  @Post('runs/:id/resume')
  async resume(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', req.originalUrl, req);
  }

  @Post('webhooks/jira')
  async jira(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', '/webhooks/jira', req);
  }

  @Post('webhooks/github')
  async github(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', '/webhooks/github', req);
  }

  @All('{*path}')
  async fallback(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, req.method, req.originalUrl, req);
  }
}

@Module({ controllers: [FactoryController] })
class AppModule {}

export async function bootNest(
  deps: ApiDeps,
  probes: Record<string, () => Promise<void>>,
  port: number,
  host = process.env.HOST?.trim() || '127.0.0.1',
  options?: { webRoot?: string; skipDoctor?: boolean },
): Promise<{ url: string; close: () => Promise<void> } | { failed: string }> {
  if (!options?.skipDoctor) {
    const report = await runDoctor(probes);
    if (!report.ok) return { failed: formatDoctor(report) };
  }
  active = deps;
  webRoot = options?.webRoot;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: false,
    cors: {
      origin: true,
      allowedHeaders: ['authorization', 'content-type', 'accept'],
      methods: ['GET', 'POST', 'OPTIONS'],
    },
  });
  if (webRoot && existsSync(webRoot)) {
    app.useStaticAssets(webRoot, { index: false });
  }
  await app.listen(port, host);
  const url = await app.getUrl();
  return { url, close: () => app.close() };
}
