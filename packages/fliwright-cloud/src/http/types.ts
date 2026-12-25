import type { FastifyRequest } from 'fastify';
import type { CloudStore } from '../CloudStore.js';

export type Role = 'member' | 'operator' | 'admin';

export interface CloudServerOptions {
  store: CloudStore;
  dataRoot: string;
  publicUrl: string;
  /** Explicit local development identity; accepted only from loopback and the configured origin. */
  localUser?: string;
  proxySecret: string;
  publicationSecret: string;
  users: Record<string, Role>;
  ciTokens: Array<{ name: string; hash: string }>;
  workerTokens: Array<{ workerId: string; hash: string }>;
  webRoot?: string;
  minFreeBytes?: number;
  maxStorageBytes?: number;
  retentionDays?: number;
  releasePages?: import('../config.js').ReleasePagesConfig;
  repositoryHosts?: string[];
}

export type Identity = {
  kind: 'browser' | 'ci' | 'worker';
  name: string;
  role: Role;
};

/**
 * The subset of a Fastify request used by identity and Worker-channel guards.
 * HTTP handlers pass FastifyRequest; the Worker WebSocket passes headers/body only.
 */
export type RequestLike = {
  headers: FastifyRequest['headers'];
  body?: unknown;
  ip?: string;
  method?: string;
  url?: string;
};
