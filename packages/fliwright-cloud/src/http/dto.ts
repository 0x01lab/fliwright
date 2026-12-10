import type { Project } from '@fliwright/cloud-protocol';

/** Every project response crosses this boundary; secrets never leave the server. */
export function safeProject(project: Project): Omit<Project, 'webhookSecretDigest'> {
  const { webhookSecretDigest: _secret, ...safe } = project;
  return safe;
}

/** One list envelope for the contract; `total` stays optional when counting is expensive. */
export type Page<T> = {
  items: T[];
  total?: number;
  nextOffset: number | null;
};

/** Stable client-facing error shape; HTTP status remains the primary signal. */
export type ApiError = {
  code: string;
  error: string;
};
