import { z } from 'zod';
import { CloudError, leaseKeySchema } from '@fliwright/cloud-protocol';
import { digest, type CloudStore } from '../CloudStore.js';
import type { ReportStore } from '../ReportStore.js';
import { cookie, equals } from './request.js';
import type { CloudServerOptions, Identity, RequestLike, Role } from './types.js';

export interface Guards {
  identity(req: RequestLike): Identity;
  team(req: RequestLike, role?: Role): Identity;
  browser(req: RequestLike, message?: string): Identity;
  operator(req: RequestLike): Identity;
  admin(req: RequestLike): Identity;
  worker(req: RequestLike): Identity;
  ownRequest(req: RequestLike, id: string): { who: Identity; request: ReturnType<CloudStore['getRequest']> };
  lease(req: RequestLike): ReturnType<typeof leaseKeySchema.parse>;
  uploadToken(req: RequestLike): string;
  pairingAdmin(req: RequestLike): Identity;
  reportScope(req: RequestLike & { url: string }, id: string): boolean;
}

export function createGuards(
  options: CloudServerOptions,
  store: CloudStore,
  reports: ReportStore,
  publicUrl: URL,
): Guards {
  const identity = (req: RequestLike): Identity => {
    const authorization = req.headers.authorization;
    if (authorization?.startsWith('Bearer ')) {
      const hash = digest(authorization.slice(7));
      const worker = options.workerTokens.find((t) => equals(t.hash, hash));
      if (worker) return { kind: 'worker', name: worker.workerId, role: 'member' };
      const pairedWorker = store.workerForCredential(hash);
      if (pairedWorker) return { kind: 'worker', name: pairedWorker, role: 'member' };
      const ci = options.ciTokens.find((t) => equals(t.hash, hash));
      if (ci) return { kind: 'ci', name: `ci:${ci.name}`, role: 'member' };
      throw new CloudError(401, 'Invalid service credential');
    }
    if (options.localUser) {
      if (
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip ?? '') ||
        req.headers.host !== publicUrl.host
      )
        throw new CloudError(401, 'Local access requires a loopback connection and configured Host');
      if (
        (req.headers.origin && req.headers.origin !== publicUrl.origin) ||
        (!['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? '') &&
          req.headers.origin !== publicUrl.origin)
      )
        throw new CloudError(403, 'Invalid request origin');
      return { kind: 'browser', name: options.localUser, role: options.users[options.localUser] };
    }
    if (
      equals(String(req.headers['x-cloud-proxy-secret'] ?? ''), options.proxySecret)
    ) {
      const name = String(req.headers['x-cloud-user'] ?? ''),
        role = Object.hasOwn(options.users, name) ? options.users[name] : undefined;
      if (role) {
        if (
          !['GET', 'HEAD', 'OPTIONS'].includes(req.method ?? '') &&
          req.headers.origin !== publicUrl.origin
        )
          throw new CloudError(403, 'Invalid request origin');
        return { kind: 'browser', name, role };
      }
    }
    throw new CloudError(401, 'Team login required');
  };

  const team = (req: RequestLike, role: Role = 'member'): Identity => {
    const who = identity(req);
    if (
      who.kind === 'worker' ||
      ['member', 'operator', 'admin'].indexOf(who.role) <
        ['member', 'operator', 'admin'].indexOf(role)
    )
      throw new CloudError(403, 'Insufficient role');
    return who;
  };

  const browser = (req: RequestLike, message = 'Browser member required'): Identity => {
    const who = team(req);
    if (who.kind !== 'browser') throw new CloudError(403, message);
    return who;
  };

  const worker = (req: RequestLike): Identity => {
    const who = identity(req);
    if (who.kind !== 'worker') throw new CloudError(403, 'Worker credential required');
    return who;
  };

  const ownRequest = (req: RequestLike, id: string) => {
    const who = team(req),
      request = store.getRequest(id);
    if (who.kind === 'ci' && request.actor !== who.name)
      throw new CloudError(403, 'Request outside CI scope');
    return { who, request };
  };

  const lease = (req: RequestLike): ReturnType<typeof leaseKeySchema.parse> => {
    const who = worker(req),
      key = leaseKeySchema.parse(req.body);
    if (key.workerId !== who.name) throw new CloudError(403, 'Wrong worker identity');
    return key;
  };

  const uploadToken = (req: RequestLike): string =>
    z
      .string()
      .min(16)
      .max(200)
      .parse(req.headers['x-publication-token']);

  const reportScope = (req: RequestLike & { url: string }, id: string) => {
    // An explicit share route/session always stays within its granted scope.
    if (req.url.startsWith('/api/shared/')) return reports.authorizeShare(cookie(req), id).sensitive;
    const who = team(req);
    if (
      who.kind === 'ci' &&
      store.getRequest(reports.publication(id).requestId).actor !== who.name
    )
      throw new CloudError(403, 'Report outside CI scope');
    return true;
  };

  return {
    identity,
    team,
    browser,
    operator: (req) => team(req, 'operator'),
    admin: (req) => team(req, 'admin'),
    worker,
    ownRequest,
    lease,
    uploadToken,
    pairingAdmin: (req) => {
      const who = team(req, 'admin');
      if (who.kind !== 'browser')
        throw new CloudError(403, 'Browser administrator required');
      return who;
    },
    reportScope,
  };
}
