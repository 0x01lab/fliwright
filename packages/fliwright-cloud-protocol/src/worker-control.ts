import { z } from 'zod';
import { deviceInventorySchema, idSchema } from './contracts.js';

/** Control messages have an explicit operation allowlist; they cannot proxy team APIs. */
export const workerOperationSchema = z.enum([
  '/api/worker/claim', '/api/worker/devices', '/api/worker/heartbeat',
  '/api/worker/result', '/api/worker/finish', '/api/worker/recover',
  '/api/worker/timeline',
  '/api/worker/assignments',
  '/api/worker/recovery/result',
  '/api/worker/diagnostics',
  '/api/worker/secure-files/read',
  '/api/worker/scans/claim', '/api/worker/scans/heartbeat', '/api/worker/scans/pin',
  '/api/worker/scans/result', '/api/worker/scans/failure',
]);
export const workerControlRequestSchema = z.object({
  type: z.literal('request'), id: z.string().uuid(),
  operation: workerOperationSchema, body: z.unknown(),
}).strict();
export const workerControlMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('response'), id: z.string().uuid(), status: z.number().int(), body: z.unknown() }).strict(),
  z.object({ type: z.literal('wake') }).strict(),
  z.object({ type: z.literal('cancel'), requestId: z.string().min(1) }).strict(),
  z.object({ type: z.literal('scan-cancel'), scanId: z.string().min(1) }).strict(),
]);
export type WorkerControlMessage = z.infer<typeof workerControlMessageSchema>;
const recoveryDeviceSchema = deviceInventorySchema.shape.devices.element.pick({ platform: true, kind: true });
/** A recovery targets the registered slot and uses the host's existing reset configuration. */
export const workerSlotRecoverySchema = recoveryDeviceSchema.extend({
  id: z.string().uuid(), workerId: idSchema, slotId: idSchema, deviceId: z.string().min(1).max(300),
}).strict();
export type WorkerSlotRecovery = z.infer<typeof workerSlotRecoverySchema>;
export const workerSlotRecoveryResultSchema = z.object({ id: z.string().uuid(), success: z.boolean() }).strict();
export interface CloudRequestClient {
  /** Successful connection/reconnection notifications for clients with a persistent transport. */
  onConnected?(listener: () => void): () => void;
  request<T>(path: string, options?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T>;
}
