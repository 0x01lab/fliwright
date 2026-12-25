import { createHash, randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { resolveFliwrightProjectRoot } from '@fliwright/core';
import { RpcError, type Input, type Permission } from '@fliwright/protocol';

export interface Project {
  cwd: string;
  runtimeRoot?: string;
  projectId: string;
  projectHandle: string;
  mode: 'blackbox' | 'whitebox';
  permissions: Permission[];
  expiresAt: string;
  revision: string;
  grantId?: string;
}
async function identity(cwd: string) {
  const info = await stat(cwd).catch(() => undefined);
  if (!info?.isDirectory() || await realpath(cwd) !== cwd || resolveFliwrightProjectRoot(cwd) !== cwd) throw new RpcError('PROJECT_CHANGED');
  return createHash('sha256').update(JSON.stringify([cwd, info.dev, info.ino])).digest('hex');
}
export class Projects {
  private entries = new Map<string, Project & { requested: Permission[]; challenge?: Input<'project.authorize'> & { challengeId: string } }>();
  private closed = false;
  constructor(private readonly release: (project: Project, revoke: boolean) => Promise<string[]>) {}
  async open(input: Input<'project.open'>) {
    if (!isAbsolute(input.path) || (input.runtimeRoot && !isAbsolute(input.runtimeRoot))) throw new RpcError('INVALID_PROJECT');
    const cwd = await realpath(input.path);
    const projectId = await identity(cwd);
    const hash = createHash('sha256').update(projectId);
    for (const file of ['fliwright.config.ts', 'pubspec.lock', 'pnpm-lock.yaml', '.git/HEAD']) {
      const info = await stat(join(cwd, file)).catch(() => undefined);
      if (info?.isFile()) hash.update(file).update(String(info.mtimeMs)).update(String(info.size));
    }
    const projectHandle = randomUUID();
    const result = { projectId, projectHandle, revision: hash.digest('hex'), permissions: ['readStatic'] as Permission[], expiresAt: new Date(Date.now() + 3600000).toISOString() };
    if (this.closed) throw new RpcError('SERVER_DISCONNECTED');
    this.entries.set(projectHandle, { ...result, cwd, runtimeRoot: input.runtimeRoot, mode: input.mode, requested: input.requestedPermissions });
    return result;
  }
  async get(handle: string, ...required: Permission[]) {
    const entry = this.entries.get(handle);
    if (!entry) throw new RpcError('INVALID_PROJECT_HANDLE');
    if (await identity(entry.cwd).catch(() => undefined) !== entry.projectId) {
      await this.close(handle);
      throw new RpcError('PROJECT_CHANGED');
    }
    if (!this.entries.has(handle) || Date.parse(entry.expiresAt) <= Date.now()) throw new RpcError('INVALID_PROJECT_HANDLE');
    if (required.some(p => !entry.permissions.includes(p))) throw new RpcError('TRUST_REQUIRED');
    return entry;
  }
  async authorize(input: Input<'project.authorize'>) {
    const entry = await this.get(input.projectHandle);
    const expiry = Date.parse(input.expiresAt);
    if (expiry <= Date.now() || expiry > Date.now() + 3600000 || input.permissions.some(p => !entry.requested.includes(p) ||
      (p === 'whitebox' && entry.mode !== 'whitebox'))) throw new RpcError('TRUST_REQUIRED');
    const challengeId = randomUUID();
    entry.challenge = { ...input, challengeId };
    return { challengeId, expiresAt: input.expiresAt };
  }
  async confirm(input: Input<'project.confirm'>) {
    const entry = await this.get(input.projectHandle);
    const challenge = entry.challenge;
    if (!challenge || challenge.challengeId !== input.challengeId || Date.parse(challenge.expiresAt) <= Date.now()) throw new RpcError('INVALID_CHALLENGE');
    delete entry.challenge;
    if (input.approved) {
      entry.permissions = [...new Set<Permission>(['readStatic', ...challenge.permissions])];
      entry.grantId = randomUUID();
      entry.expiresAt = challenge.expiresAt;
    }
    return { permissions: entry.permissions, grantId: entry.grantId, expiresAt: entry.expiresAt };
  }
  async revoke(input: Input<'project.revoke'>) {
    const entry = await this.get(input.projectHandle);
    if (entry.grantId !== input.grantId) throw new RpcError('TRUST_REQUIRED');
    this.entries.delete(input.projectHandle);
    return { pendingTaskIds: await this.release(entry, true) };
  }
  async close(handle: string) {
    const entry = this.entries.get(handle);
    this.entries.delete(handle);
    if (entry) await this.release(entry, false);
    return { closed: Boolean(entry) };
  }
  async disconnect() {
    this.closed = true;
    await Promise.allSettled([...this.entries.keys()].map(key => this.close(key)));
  }
}
