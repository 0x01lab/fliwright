export const protocolVersion = 1;

export interface Hello {
  protocolVersion: number;
  capabilities: string[];
}

export interface Welcome extends Hello {
  instanceId: string;
}

export interface TaskEvent {
  projectId: string;
  taskId: string;
  runId: string;
  seq: number;
  state: 'preparing' | 'running' | 'waiting' | 'paused' | 'takeover' | 'finding-review'
    | 'completed' | 'failed' | 'cancelled' | 'stopping' | 'lost';
  kind: string;
  artifactRef?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function failure(id: string | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export const capabilities = ['project.open', 'tests.catalog', 'resources.list', 'resources.read', 'resources.action', 'resources.agent', 'devices.list', 'robot', 'explore.plan', 'map.plan', 'map.coverage', 'map.evidence', 'task.replay', 'map.review', 'task.event'];

export function reply(line: string, instanceId: string, dispatch?: (id: string, method: string, params: Record<string, unknown>) => Promise<unknown>) {
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    return failure(null, -32700, 'Parse error');
  }
  if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return failure(null, -32600, 'Invalid request');
  }
  const { id, method, params } = request;
  if (id === undefined) return;
  if (typeof id !== 'string') return failure(null, -32600, 'Expected a string request ID');
  if (method !== 'host.hello') {
    if (!dispatch) return failure(id, -32601, 'Method not found');
    if (!isObject(params)) return failure(id, -32602, 'Invalid parameters');
    return dispatch(id, method, params);
  }
  if (!isObject(params) || !Number.isSafeInteger(params.protocolVersion) ||
      !Array.isArray(params.capabilities) || !params.capabilities.every(item => typeof item === 'string')) {
    return failure(id, -32602, 'Invalid hello parameters');
  }
  if (params.protocolVersion !== protocolVersion) {
    return {
      jsonrpc: '2.0', id,
      error: {
        code: -32001, message: 'Incompatible Studio protocol',
        data: { reason: 'protocol-version', recoverable: false, nextStep: 'Update Studio', protocolVersion },
      },
    };
  }
  const result: Welcome = { protocolVersion, capabilities: capabilities.filter(name => (params.capabilities as string[]).includes(name)), instanceId };
  return { jsonrpc: '2.0', id, result };
}
