import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { idSchema } from '@fliwright/cloud-protocol';

export const equals = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const param = (req: FastifyRequest, key: string) =>
  idSchema.parse((req.params as Record<string, string>)[key]);

export const query = (req: FastifyRequest) =>
  req.query as Record<string, string | undefined>;

export const cookie = (req: { headers: FastifyRequest['headers'] }) => {
  const raw = req.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('cloud_share='));
  return raw?.slice('cloud_share='.length) ?? '';
};
