import 'reflect-metadata';
import { Controller, Get, Module, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import { formatDoctor, runDoctor } from '@factory/core';
import { dispatch, type ApiDeps } from './dispatch.js';

let active: ApiDeps | undefined;

function current(): ApiDeps {
  if (!active) throw new Error('api dependencies are not configured');
  return active;
}

async function send(
  res: Response,
  method: string,
  url: string,
  req: RawBodyRequest<Request>,
): Promise<void> {
  const body = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.alloc(0);
  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    headers[key] = Array.isArray(value) ? value[0] : value;
  }
  try {
    const result = await dispatch(current(), {
      method,
      url,
      headers,
      body,
      remote: req.ip ?? 'nest',
    });
    res.status(result.status).type(result.contentType).send(result.body);
  } catch (error) {
    current().logger?.error(
      {
        err: error instanceof Error ? error.message : 'unknown error',
        method,
        url,
      },
      'request failed',
    );
    if (!res.headersSent) {
      res.status(503).type('text/plain').send('unavailable');
    }
  }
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

  @Get('issues')
  async issues(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/issues', req);
  }

  @Get('config')
  async readConfig(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', '/config', req);
  }

  @Put('config')
  async writeConfig(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'PUT', '/config', req);
  }

  @Get('runs')
  async runs(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'GET', req.originalUrl, req);
  }

  @Get('runs/:id')
  async runDetail(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'GET', `/runs/${id}`, req);
  }

  @Get('runs/:id/artifacts/:artifactId')
  async artifact(
    @Param('id') id: string,
    @Param('artifactId') artifactId: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'GET', `/runs/${id}/artifacts/${artifactId}`, req);
  }

  @Post('runs/:id/cancel')
  async cancel(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'POST', `/runs/${id}/cancel`, req);
  }

  @Post('runs/:id/resume')
  async resume(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'POST', `/runs/${id}/resume`, req);
  }

  @Post('runs/:id/info')
  async info(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'POST', `/runs/${id}/info`, req);
  }

  @Post('runs/:id/approve')
  async approve(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'POST', `/runs/${id}/approve`, req);
  }

  @Post('runs/:id/reject')
  async reject(
    @Param('id') id: string,
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
  ): Promise<void> {
    await send(res, 'POST', `/runs/${id}/reject`, req);
  }

  @Post('webhooks/jira')
  async jira(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', '/webhooks/jira', req);
  }

  @Post('webhooks/github')
  async github(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    await send(res, 'POST', '/webhooks/github', req);
  }
}

@Module({ controllers: [FactoryController] })
class AppModule {}

export async function bootNest(
  deps: ApiDeps,
  probes: Record<string, () => Promise<void>>,
  port: number,
): Promise<{ url: string; close: () => Promise<void> } | { failed: string }> {
  const report = await runDoctor(probes);
  if (!report.ok) return { failed: formatDoctor(report) };
  active = deps;
  const app = await NestFactory.create(AppModule, { rawBody: true, logger: false });
  const origins = (process.env.FRONTEND_ORIGIN ?? 'http://127.0.0.1:5173,http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  app.enableCors({
    origin: origins,
    allowedHeaders: ['Authorization', 'Content-Type'],
    methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  });
  const host = process.env.HOST?.trim() || '127.0.0.1';
  await app.listen(port, host);
  const url = await app.getUrl();
  return { url, close: () => app.close() };
}
