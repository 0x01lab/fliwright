import type { FastifyInstance, FastifyReply } from 'fastify';
import { displayRepositoryPath } from '../../project-setup.js';
import type { RouteContext } from '../context.js';

/** One release cycle of alias support; the contract fixes this date before Phase 4 ships. */
const SUNSET = '2027-06-30';
const CONTRACT =
  '/docs/superpowers/specs/2026-12-09-cloud-admin-resource-contract.md';

export function deprecated(reply: FastifyReply, successor: string) {
  return reply
    .header('Deprecation', 'true')
    .header('Sunset', SUNSET)
    .header(
      'Link',
      `<${successor}>; rel="successor-version", <${CONTRACT}>; rel="deprecation"`,
    );
}

/**
 * Deprecated read-only projections retained for the migration window.
 * They must not gain new fields or behavior; see the resource contract.
 */
export function registerLegacyRoutes(app: FastifyInstance, ctx: RouteContext) {
  const { store } = ctx;

  app.get('/api/targets', (req, reply) => {
    ctx.team(req);
    deprecated(reply, '/api/projects');
    const active = new Set(store.projects().filter(project => project.archivedAt === undefined).map(project => project.id));
    return store.targets().filter(target => active.has(target.id)).map((t) => ({
      id: t.id,
      name: t.name,
      repositoryPath: displayRepositoryPath(t.repository),
      suites: ctx.derivedSuiteIds(t),
      scenarios: t.scenarios,
    }));
  });
}
