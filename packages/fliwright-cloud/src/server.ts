import { ReleasePages } from './ReleasePages.js';
import Fastify from 'fastify';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { CloudError, redactDiagnostic } from '@fliwright/cloud-protocol';
import { CloudStore } from './CloudStore.js';
import { ReportStore } from './ReportStore.js';
import { TestPlanStore } from './TestPlanStore.js';
import { ProjectSecureFiles } from './ProjectSecureFiles.js';
import { registerTestPlanRoutes } from './test-plan-routes.js';
import { registerWebMcpRoutes } from './webmcp-routes.js';
import { createBaseContext, type RouteContext } from './http/context.js';
import { registerDeviceRoutes } from './http/routes/devices.js';
import { registerLegacyRoutes } from './http/routes/legacy.js';
import { registerProjectRoutes } from './http/routes/projects.js';
import { registerRequestRoutes } from './http/routes/requests.js';
import { registerRunReportRoutes } from './http/routes/run-reports.js';
import { registerServiceRoutes } from './http/routes/service.js';
import { registerStaticRoutes } from './http/routes/static.js';
import { registerWorkerChannel } from './http/routes/worker-channel.js';
import { registerWorkerRoutes } from './http/routes/workers.js';
import type { CloudServerOptions } from './http/types.js';

export type { CloudServerOptions, Role } from './http/types.js';

/** Management server. Worker credentials cannot access team or administrative routes. */
export function createCloudServer(options: CloudServerOptions) {
  const app = Fastify({
    logger: false,
    bodyLimit: 32 * 1024 * 1024,
    requestTimeout: 60000,
  });
  if (!options.proxySecret || !options.publicationSecret)
    throw new Error('Proxy and publication secrets are required');
  const { store } = options,
    publicUrl = new URL(options.publicUrl);
  if (options.localUser && (!['127.0.0.1', '[::1]', 'localhost'].includes(publicUrl.hostname) ||
      !Object.hasOwn(options.users, options.localUser)))
    throw new Error('Local browser access requires a loopback publicUrl and registered user');

  const reports = new ReportStore(store, options.dataRoot, options);
  const secureFiles = new ProjectSecureFiles(store, join(options.dataRoot, '.project-secure-files.key'));
  reports.reconcile();
  const releases = new ReleasePages(store, options.releasePages);
  const plans = new TestPlanStore(store, reports, releases);
  store.onMergeCatalog((catalog, merge) => plans.runMergePlan(catalog, merge));
  const base = createBaseContext({ options, store, reports, plans, secureFiles, publicUrl });

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body),
  );
  app.addHook('onSend', async (_req, reply) => {
    reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
  });
  app.setErrorHandler((error, req, reply) => {
    const err = error instanceof Error ? error : new Error('Unknown error');
    const status =
      error instanceof ZodError
        ? 400
        : error instanceof CloudError
          ? error.statusCode
          : 'statusCode' in err && typeof err.statusCode === 'number'
            ? err.statusCode
            : 500;
    if (status >= 500) console.error(JSON.stringify({ at: new Date().toISOString(), level: 'error', event: 'server.request_failed', requestId: req.id, method: req.method, route: req.routeOptions.url,
      message: base.redact(redactDiagnostic(err.message, base.secrets)), stack: base.redact(redactDiagnostic(err.stack ?? '', base.secrets)) }));
    reply.status(status).send({
      error: status >= 500 ? 'Service operation failed' : base.redact(err.message),
    });
  });

  // The Worker channel must exist before HTTP routes read connection/recovery state.
  const channel = registerWorkerChannel(app, base);
  const ctx: RouteContext = { ...base, channel };

  registerServiceRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerTestPlanRoutes(app, ctx.plans, ctx.team);
  registerWebMcpRoutes(app, {
    store,
    reports,
    plans,
    secrets: base.secrets,
    authenticate: (req) => ctx.browser(req, 'Team browser access required').name,
  });
  registerRequestRoutes(app, ctx);
  registerRunReportRoutes(app, ctx);
  registerDeviceRoutes(app, ctx);
  registerWorkerRoutes(app, ctx);
  registerLegacyRoutes(app, ctx);
  registerStaticRoutes(
    app,
    options.webRoot ?? fileURLToPath(new URL('./web', import.meta.url)),
  );

  app.addHook('onReady', async () => releases.tick());
  const maintenance = setInterval(() => {
    try {
      releases.tick();
      store.expireLeases();
      store.expireCatalogScans();
      reports.reconcile();
      reports.sweep();
      store.workerTimelines.sweep();
      store.workerDiagnostics.sweep();
    } catch {
      /* health/operations endpoints retain state for diagnosis */
    }
  }, 10000);
  maintenance.unref();
  app.addHook('onClose', async () => { clearInterval(maintenance); await releases.close(); });
  return app;
}
