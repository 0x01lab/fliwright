import { isIP } from 'node:net';
import { CloudError } from '@fliwright/cloud-protocol';
import type { CloudStore } from '../CloudStore.js';
import type { ProjectSecureFiles } from '../ProjectSecureFiles.js';
import type { ReportStore } from '../ReportStore.js';
import type { TestPlanStore } from '../TestPlanStore.js';
import type { WorkerControlChannel } from '../worker-control.js';
import { createGuards, type Guards } from './guards.js';
import type { CloudServerOptions } from './types.js';

export type BaseContext = {
  options: CloudServerOptions;
  store: CloudStore;
  reports: ReportStore;
  plans: TestPlanStore;
  secureFiles: ProjectSecureFiles;
  publicUrl: URL;
  secrets: string[];
  redact(message: string): string;
  requireSecureFileTransport(): void;
  validateRepository(repository: string): void;
  derivedSuiteIds(target: ReturnType<CloudStore['targets']>[number]): string[];
} & Guards;

export type RouteContext = BaseContext & { channel: WorkerControlChannel };

export function createBaseContext(input: {
  options: CloudServerOptions;
  store: CloudStore;
  reports: ReportStore;
  plans: TestPlanStore;
  secureFiles: ProjectSecureFiles;
  publicUrl: URL;
}): BaseContext {
  const { options, store, publicUrl } = input;
  const secrets = [options.proxySecret, options.publicationSecret];
  const redact = (message: string) =>
    secrets
      .reduce(
        (text, secret) => (secret ? text.split(secret).join('[redacted]') : text),
        message,
      )
      .replace(/(?:wss?|https?):\/\/[^\s"']+/g, '[endpoint]')
      .slice(0, 4000);

  const requireSecureFileTransport = () => {
    if (
      publicUrl.protocol !== 'https:' &&
      !['127.0.0.1', '[::1]', 'localhost'].includes(publicUrl.hostname)
    )
      throw new CloudError(403, 'Secure files require HTTPS or a loopback Cloud URL');
  };

  const validateRepository = (repository: string) => {
    let url: URL;
    try {
      url = new URL(repository);
    } catch {
      throw new CloudError(400, 'Repository must be an absolute HTTPS or SSH URL');
    }
    if (
      !['https:', 'ssh:'].includes(url.protocol) ||
      (url.username && url.protocol === 'https:') ||
      url.password
    )
      throw new CloudError(400, 'Repository URL protocol or credentials are not allowed');
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!options.repositoryHosts?.some((allowed) => allowed.toLowerCase() === host))
      throw new CloudError(400, 'Repository host is not in the deployment allowlist');
    const privateV4 =
      /^10\.|^127\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^0\./.test(host);
    const privateV6 =
      host === '::1' ||
      host === '::' ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host);
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      privateV4 ||
      privateV6 ||
      (isIP(host) && (host === '255.255.255.255' || host === '224.0.0.1'))
    )
      throw new CloudError(400, 'Local and private repository hosts are not allowed');
  };

  const derivedSuiteIds = (target: ReturnType<CloudStore['targets']>[number]) => {
    if (target.suiteMode !== 'directories') return Object.keys(target.suites);
    const project = store.project(target.id);
    const catalog = store
      .catalogs(target.id)
      .find(
        (item) =>
          item.status === 'ready' && item.configRevision === project.configRevision,
      );
    return catalog?.suites.map((suite) => suite.id) ?? [];
  };

  return {
    ...input,
    secrets,
    redact,
    requireSecureFileTransport,
    validateRepository,
    derivedSuiteIds,
    ...createGuards(options, store, input.reports, publicUrl),
  };
}
