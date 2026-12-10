import { extname } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CloudError, idSchema, publicationSchema } from '@fliwright/cloud-protocol';
import type { RouteContext } from '../context.js';
import { param, query } from '../request.js';
import { deprecated } from './legacy.js';

export function registerRunReportRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store, reports, publicUrl } = ctx;

  const list = (req: FastifyRequest, projectId?: string) => {
    ctx.browser(req, 'Team access required');
    const parsed = z.object({
      offset: z.coerce.number().int().min(0).default(0),
      projectId: idSchema.optional(),
    }).parse(query(req));
    return reports.listPublished(parsed.offset, projectId ?? parsed.projectId);
  };
  app.get('/api/run-reports', (req) => list(req));
  app.get('/api/reports', (req, reply) => {
    deprecated(reply, '/api/run-reports');
    const { targetId } = z.object({ targetId: idSchema.optional() }).parse(query(req));
    return list(req, targetId);
  });

  app.post('/api/worker/publications', (req) => {
    const key = ctx.lease(req),
      body = z
        .object({ publication: publicationSchema })
        .passthrough()
        .parse(req.body);
    return reports.create(key, body.publication);
  });
  app.put('/api/publications/:id/file', (req) => {
    const id = param(req, 'id');
    if (!Buffer.isBuffer(req.body))
      throw new CloudError(400, 'Expected binary file');
    reports.put(
      id,
      ctx.uploadToken(req),
      z.string().parse(query(req).path),
      req.body,
    );
    return { stored: true };
  });
  app.post('/api/publications/:id/commit', (req) =>
    reports.commit(param(req, 'id'), ctx.uploadToken(req)),
  );

  const families = [
    { prefix: '/api/run-reports', shared: false, successor: '/api/run-reports' },
    { prefix: '/api/shared/run-reports', shared: true, successor: '/api/shared/run-reports' },
    { prefix: '/api/reports', shared: false, successor: '/api/run-reports' },
    { prefix: '/api/shared/reports', shared: true, successor: '/api/shared/run-reports' },
  ];
  for (const { prefix, shared, successor } of families) {
    const legacy = prefix === '/api/reports' || prefix === '/api/shared/reports';
    app.get(`${prefix}/:id`, (req, reply) => {
      const id = param(req, 'id');
      if (legacy) deprecated(reply, `${successor}/${id}`);
      return reports.view(id, ctx.reportScope(req, id), !shared);
    });
    app.get(`${prefix}/:id/file`, (req, reply) => {
      const id = param(req, 'id'),
        path = z.string().max(500).parse(query(req).path),
        body = reports.file(id, path, ctx.reportScope(req, id));
      if (legacy) deprecated(reply, `${successor}/${id}/file`);
      const type =
        (
          {
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.webp': 'image/webp',
          } as Record<string, string>
        )[extname(path).toLowerCase()] ?? 'text/plain; charset=utf-8';
      reply.type(type);
      return reply.send(body);
    });
  }

  for (const prefix of ['/api/run-reports', '/api/reports']) {
    const legacy = prefix === '/api/reports';
    app.get(`${prefix}/:id/shares`, (req, reply) => {
      ctx.team(req);
      if (legacy) deprecated(reply, `/api/run-reports/${param(req, 'id')}/shares`);
      return reports.shares(param(req, 'id'));
    });
    app.post(`${prefix}/:id/shares`, (req, reply) => {
      const who = ctx.browser(req);
      if (legacy) deprecated(reply, `/api/run-reports/${param(req, 'id')}/shares`);
      const input = z
          .object({
            ttlMs: z.number().int().positive(),
            sensitive: z.boolean().default(false),
          })
          .strict()
          .parse(req.body),
        share = reports.share(
          param(req, 'id'),
          who.name,
          input.ttlMs,
          input.sensitive,
        );
      reply.status(201);
      return { ...share, url: new URL(`/share#${share.token}`, publicUrl).href };
    });
  }
  app.delete('/api/shares/:id', (req) => {
    const who = ctx.browser(req);
    reports.revoke(param(req, 'id'), who.name);
    return { revoked: true };
  });
  app.post('/api/share/exchange', (req, reply) => {
    if (req.headers.origin !== publicUrl.origin)
      throw new CloudError(403, 'Invalid request origin');
    const { token } = z
        .object({ token: z.string().min(16).max(200) })
        .strict()
        .parse(req.body),
      session = reports.exchange(token);
    reply.header(
      'Set-Cookie',
      `cloud_share=${session.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor((session.expiresAt - store.now()) / 1000)}${publicUrl.protocol === 'https:' ? '; Secure' : ''}`,
    );
    return { url: `/shared/run-reports/${session.bundleId}` };
  });
}
