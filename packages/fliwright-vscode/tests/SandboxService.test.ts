import { clearFlutterMockRoutes } from '../src/sandbox/SandboxService.js';
import { describe, expect, it, vi } from 'vitest';
import { Uri } from 'vscode';
import { SandboxService } from '../src/sandbox/SandboxService.js';
import type { MockDiscoveryResult, MockRuleEntry } from '../src/types.js';

describe('SandboxService', () => {
  it('applies a mock rule and reflects it via getActiveRules', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
    ]);
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return { mode: 'http', serverPort: 12345, routes: [{ method: 'GET', path: '/v1/token' }] };
      }
      return { routes: [{ method: 'GET', path: '/v1/token' }] };
    });
    const service = new SandboxService();
    const driver = { mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    const entry = mockRule('success');

    const applied = await service.applyRule(driver, entry);

    expect(routeFlutter).toHaveBeenCalledWith('/v1/token', {
      id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success',
      method: 'GET',
      status: 200,
      delay: undefined,
      headers: undefined,
      body: { ok: true },
    });
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.mock.debugState', {});
    expect(sendRequest).toHaveBeenCalledWith('ext.fliwright.mock.listRoutes', {});
    expect(applied.ruleName).toBe('success');

    const active = await service.getActiveRules(driver);
    expect(active).toMatchObject([{ endpoint: '/v1/token', method: 'GET', ruleName: 'success' }]);
  });

  it('accepts wrapped VM service extension payloads', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'fliwright-vscode:POST:%2Fapi%2Fv1%2Fuser%2Finfo:success', method: 'POST', path: '/api/v1/user/info' },
    ]);
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return {
          result: JSON.stringify({
            mode: 'dio',
            interceptorInjected: true,
            routes: [],
          }),
        };
      }
      return {
        result: JSON.stringify({
          routes: [{ method: 'POST', path: '/api/v1/user/info' }],
        }),
      };
    });
    const service = new SandboxService();
    const driver = { mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    const entry = mockRule('success');
    entry.endpoint = '/api/v1/user/info';
    entry.method = 'POST';

    const applied = await service.applyRule(driver, entry);

    expect(applied).toMatchObject({
      endpoint: '/api/v1/user/info',
      method: 'POST',
      ruleName: 'success',
    });
    expect(await service.getActiveRules(driver)).toMatchObject([
      { endpoint: '/api/v1/user/info', method: 'POST', ruleName: 'success' },
    ]);
  });

  it('keeps only one active rule per method and endpoint (store-backed)', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:error', method: 'GET', path: '/v1/token' },
    ]);
    const service = new SandboxService();
    const driver = { mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    const success = mockRule('success');
    const error = mockRule('error');
    error.rule.status = 400;

    await service.applyRule(driver, success);
    await service.applyRule(driver, error);

    const active = await service.getActiveRules(driver);
    expect(active).toHaveLength(1);
    expect(active[0]?.ruleName).toBe('error');
  });

  it('routes multiple rules directly through the same driver', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = httpReadySendRequest([
      { method: 'GET', path: '/v1/token' },
      { method: 'GET', path: '/v1/profile' },
    ]);
    const service = new SandboxService();
    const driver = { mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    const first = mockRule('success');
    const second = mockRule('error');
    second.endpoint = '/v1/profile';

    await service.applyRule(driver, first);
    await service.applyRule(driver, second);

    expect(routeFlutter).toHaveBeenCalledTimes(2);
  });

  it('stops only the currently active rule for an endpoint', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const removeFlutterRoute = vi.fn().mockImplementation(async () => {
      store.length = 0;
    });
    // Mutable "store": stopRule mutates it via removeFlutterRoute, and every
    // listFlutterRoutes call reflects the current store. This makes the test
    // robust to the number of internal reads stopRule performs.
    const store: Array<{ id: string; method: string; path: string }> = [
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
    ];
    const listFlutterRoutes = vi.fn().mockImplementation(async () => [...store]);
    const service = new SandboxService();
    const success = mockRule('success');
    const error = mockRule('error');

    await service.applyRule(
      { mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any,
      success,
    );

    const stopDriverError = { mock: { removeFlutterRoute, listFlutterRoutes } } as any;
    await expect(service.stopRule(stopDriverError, error)).resolves.toBe(false);
    expect(removeFlutterRoute).not.toHaveBeenCalled();
    expect(await service.getActiveRules(stopDriverError)).toMatchObject([
      { endpoint: '/v1/token', method: 'GET', ruleName: 'success' },
    ]);

    const stopDriverSuccess = { mock: { removeFlutterRoute, listFlutterRoutes } } as any;
    await expect(service.stopRule(stopDriverSuccess, success)).resolves.toBe(true);
    expect(removeFlutterRoute).toHaveBeenCalledWith('/v1/token', 'GET');
    expect(await service.getActiveRules(stopDriverSuccess)).toEqual([]);
  });

  it('stops an applied rule through the Flutter removeRoute API even before Flutter mode is established', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const store: Array<{ id: string; method: string; path: string }> = [
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
    ];
    const removeFlutterRoute = vi.fn().mockImplementation(async () => {
      store.length = 0;
    });
    const listFlutterRoutes = vi.fn().mockImplementation(async () => [...store]);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const service = new SandboxService();
    const success = mockRule('success');

    await service.applyRule({ mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, success);

    const stopDriver = { mock: { removeFlutterRoute, listFlutterRoutes } } as any;
    await expect(service.stopRule(stopDriver, success)).resolves.toBe(true);
    expect(removeFlutterRoute).toHaveBeenCalledWith('/v1/token', 'GET');
    expect(await service.getActiveRules(stopDriver)).toEqual([]);
  });

  it('throws when Flutter still lists the route after stop', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const removeFlutterRoute = vi.fn().mockResolvedValue(undefined);
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
    ]);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const service = new SandboxService();
    const success = mockRule('success');

    await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, success);

    const stopDriver = { mock: { removeFlutterRoute, listFlutterRoutes } } as any;
    await expect(service.stopRule(stopDriver, success)).rejects.toThrow(
      'Flutter mock route is still active after stop: GET /v1/token',
    );
    // Store still lists it -> active reflects that.
    expect(await service.getActiveRules(stopDriver)).toMatchObject([
      { endpoint: '/v1/token', method: 'GET', ruleName: 'success' },
    ]);
  });

  it('reapplies the same route after stop when addRoute returns a stringified VM service payload', async () => {
    const routeFlutter = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        result: JSON.stringify(vmExtensionResult({ success: true, id: 'reapplied-route' })),
      });
    const store: Array<{ id: string; method: string; path: string }> = [];
    const removeFlutterRoute = vi.fn().mockImplementation(async () => {
      store.length = 0;
    });
    const listFlutterRoutes = vi.fn().mockImplementation(async () => [...store]);
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return {
          mode: 'http',
          serverPort: 12345,
          routes: [],
        };
      }
      return { routes: [] };
    });
    const service = new SandboxService();
    const driver = { mock: { routeFlutter, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    const entry = mockRule('success');
    entry.endpoint = '/api/v1/user/info';
    entry.method = 'POST';

    await service.applyRule(driver, entry);
    store.push({
      id: 'fliwright-vscode:POST:%2Fapi%2Fv1%2Fuser%2Finfo:success',
      method: 'POST',
      path: '/api/v1/user/info',
    });
    await expect(service.stopRule({ mock: { removeFlutterRoute, listFlutterRoutes } } as any, entry)).resolves.toBe(true);
    const reapplied = await service.applyRule(driver, entry);
    store.push({
      id: 'fliwright-vscode:POST:%2Fapi%2Fv1%2Fuser%2Finfo:success',
      method: 'POST',
      path: '/api/v1/user/info',
    });

    expect(removeFlutterRoute).toHaveBeenCalledWith('/api/v1/user/info', 'POST');
    expect(routeFlutter).toHaveBeenCalledTimes(2);
    expect(reapplied).toMatchObject({
      endpoint: '/api/v1/user/info',
      method: 'POST',
      ruleName: 'success',
    });
    expect(await service.getActiveRules(driver)).toMatchObject([
      { endpoint: '/api/v1/user/info', method: 'POST', ruleName: 'success' },
    ]);
  });

  it('stops a Flutter route even when the store lists it without prior local apply', async () => {
    const store: Array<{ id: string; method: string; path: string }> = [
      {
        id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success',
        method: 'GET',
        path: '/v1/token',
      },
    ];
    const removeFlutterRoute = vi.fn().mockImplementation(async () => {
      store.length = 0;
    });
    const listFlutterRoutes = vi.fn().mockImplementation(async () => [...store]);
    const service = new SandboxService();
    const driver = { mock: { removeFlutterRoute, listFlutterRoutes } } as any;

    await expect(service.stopRule(driver, mockRule('success'))).resolves.toBe(true);

    expect(removeFlutterRoute).toHaveBeenCalledWith('/v1/token', 'GET');
  });

  it('applies index default rules and skips invalid files', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const service = new SandboxService();

    const result = await service.applyDefaultMocks({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, discovery());

    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.ruleName).toBe('error');
    expect(result.skipped).toBe(1);
    expect(routeFlutter).toHaveBeenCalledWith('/v1/token', expect.objectContaining({ status: 500 }));
  });

  it('applies default mocks in bulk without starting a controller', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = httpReadySendRequest([
      { method: 'GET', path: '/v1/token' },
      { method: 'POST', path: '/v1/profile' },
    ]);
    const service = new SandboxService();
    const result = discovery();
    result.endpoints.push({
      kind: 'endpoint',
      uri: Uri.file('/tmp/profile.json'),
      indexed: true,
      endpointFile: {
        version: 1,
        name: 'Profile',
        method: 'POST',
        endpoint: '/v1/profile',
        rules: [
          { name: 'success', status: 201 },
        ],
      },
    });

    await service.applyDefaultMocks({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, result);

    expect(routeFlutter).toHaveBeenCalledTimes(2);
  });

  it('does not mark a Dio mock active when the interceptor is not injected', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = vi.fn().mockResolvedValue({
      mode: 'dio',
      interceptorInjected: false,
      routes: [{ method: 'GET', path: '/v1/token' }],
    });
    const service = new SandboxService();
    const entry = mockRule('success');

    await expect(service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry)).rejects.toThrow(
      'FliwrightDioMockInterceptor is not injected',
    );

    expect(routeFlutter).toHaveBeenCalledOnce();
  });

  it('surfaces strict routeFlutter errors before active verification', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    routeFlutter.mockRejectedValueOnce(new Error('Flutter mock route registration failed: Invalid route JSON: bad payload'));
    const sendRequest = vi.fn();
    const service = new SandboxService();
    const entry = mockRule('success');

    await expect(service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry)).rejects.toThrow(
      'Flutter mock route registration failed: Invalid route JSON: bad payload',
    );

    expect(routeFlutter).toHaveBeenCalledOnce();
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it('does not mark a mock active when Flutter explicitly reports a failed registration', async () => {
    const routeFlutter = vi.fn().mockResolvedValue({ success: false });
    const sendRequest = vi.fn().mockResolvedValue({
      mode: 'http',
      serverPort: 12345,
      routes: [],
    });
    const service = new SandboxService();
    const entry = mockRule('success');

    await expect(service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry)).rejects.toThrow(
      'Flutter mock route was not registered: GET /v1/token. Available Flutter routes: (none)',
    );
  });

  it('accepts completed routeFlutter calls when the extension returns an empty success payload', async () => {
    const routeFlutter = vi.fn().mockResolvedValue({});
    const sendRequest = vi.fn().mockResolvedValue({
      mode: 'http',
      serverPort: 12345,
      routes: [],
    });
    const service = new SandboxService();

    const applied = await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, mockRule('success'));

    expect(applied.ruleName).toBe('success');
  });

  it('accepts completed routeFlutter calls even when the extension returns no payload', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const sendRequest = vi.fn().mockResolvedValue({
      mode: 'http',
      serverPort: 12345,
      routes: [],
    });
    const service = new SandboxService();

    const applied = await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, mockRule('success'));

    expect(applied.ruleName).toBe('success');
  });

  it('accepts successful addRoute even when immediate route list is stale', async () => {
    const routeFlutter = vi.fn().mockResolvedValue({
      result: JSON.stringify({ success: true, id: 'registered-route' }),
    });
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return {
          result: JSON.stringify({
            mode: 'dio',
            interceptorInjected: true,
            routes: [],
          }),
        };
      }
      return {
        result: JSON.stringify({ routes: [] }),
      };
    });
    const service = new SandboxService();
    const entry = mockRule('success');
    entry.endpoint = '/api/v1/user/info';
    entry.method = 'POST';

    const applied = await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry);

    expect(applied).toMatchObject({
      endpoint: '/api/v1/user/info',
      method: 'POST',
      ruleName: 'success',
    });
  });

  it('accepts completed routeFlutter calls with a VM Success envelope when the immediate route list is stale', async () => {
    const routeFlutter = vi.fn().mockResolvedValue({ type: 'Success' });
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return {
          result: JSON.stringify({
            mode: 'dio',
            interceptorInjected: true,
            routes: [],
          }),
        };
      }
      return {
        result: JSON.stringify({ routes: [] }),
      };
    });
    const service = new SandboxService();
    const entry = mockRule('success');
    entry.endpoint = '/api/v1/user/info';
    entry.method = 'POST';

    const applied = await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry);

    expect(applied).toMatchObject({
      endpoint: '/api/v1/user/info',
      method: 'POST',
      ruleName: 'success',
    });
  });

  it('accepts real VM service extension response wrappers', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(vmExtensionResult({ success: true, id: 'registered-route' }));
    const sendRequest = vi.fn().mockImplementation(async (method: string) => {
      if (method === 'ext.fliwright.mock.debugState') {
        return vmExtensionResult({
          mode: 'dio',
          interceptorInjected: true,
          routes: [],
        });
      }
      return vmExtensionResult({
        routes: [{ method: 'POST', path: '/api/v1/user/info' }],
      });
    });
    const service = new SandboxService();
    const entry = mockRule('success');
    entry.endpoint = '/api/v1/user/info';
    entry.method = 'POST';

    const applied = await service.applyRule({ mock: { routeFlutter }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any, entry);

    expect(applied).toMatchObject({
      endpoint: '/api/v1/user/info',
      method: 'POST',
      ruleName: 'success',
    });
  });

  it('clear returns the pre-clear route count and empties the store', async () => {
    const before = [
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
      { id: 'fliwright-vscode:GET:%2Fv1%2Fprofile:success', method: 'GET', path: '/v1/profile' },
    ];
    // listFlutterRoutes reads the pre-clear store, then clearFlutterRoutes
    // empties it; subsequent reads (e.g. getActiveRules) reflect an empty store.
    const store: typeof before = [...before];
    const listFlutterRoutes = vi.fn().mockImplementation(async () => [...store]);
    const clearFlutterRoutes = vi.fn().mockImplementation(async () => {
      store.length = 0;
    });
    const service = new SandboxService();
    const driver = { mock: { clearFlutterRoutes, listFlutterRoutes } } as any;
    const count = await service.clear(driver);
    expect(count).toBe(before.length);
    expect(listFlutterRoutes).toHaveBeenCalledOnce();
    expect(clearFlutterRoutes).toHaveBeenCalledOnce();
    expect(await service.getActiveRules(driver)).toEqual([]);
  });

  it('clears routes through the Flutter clearRoutes API even before Flutter mode is established', async () => {
    const routeFlutter = vi.fn().mockResolvedValue(undefined);
    const clearFlutterRoutes = vi.fn().mockResolvedValue(undefined);
    const listFlutterRoutes = vi.fn().mockResolvedValue([]);
    const sendRequest = httpReadySendRequest([{ method: 'GET', path: '/v1/token' }]);
    const service = new SandboxService();
    const driver = { mock: { routeFlutter, clearFlutterRoutes, listFlutterRoutes }, mockDebug: () => sendRequest('ext.fliwright.mock.debugState',{}), mockRoutes: () => sendRequest('ext.fliwright.mock.listRoutes',{}) } as any;
    await service.applyRule(driver, mockRule('success'));

    await service.clear(driver);

    expect(clearFlutterRoutes).toHaveBeenCalledOnce();
    expect(await service.getActiveRules(driver)).toEqual([]);
  });

  it('does not send a second clear command if the shared service rejects the first', async () => {
    const clearFlutterRoutes = vi.fn().mockRejectedValue(new Error('session detached'));
    const sendRequest = vi.fn();
    await expect(clearFlutterMockRoutes({mock:{clearFlutterRoutes},sendRequest} as any)).rejects.toThrow('session detached');
    expect(clearFlutterRoutes).toHaveBeenCalledOnce();
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it('reads active rules from the Flutter store, marking foreign routes as external', async () => {
    const service = new SandboxService();
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'fliwright-vscode:GET:%2Fv1%2Ftoken:success', method: 'GET', path: '/v1/token' },
      { id: 'test-script-route', method: 'POST', path: '/v1/profile' },
    ]);
    const routeFlutter = vi.fn();
    const removeFlutterRoute = vi.fn();
    const clearFlutterRoutes = vi.fn();

    const active = await service.getActiveRules({
      mock: { listFlutterRoutes, routeFlutter, removeFlutterRoute, clearFlutterRoutes },
    } as any);

    // getActiveRules is the sole connect/reload entry point from extension.ts,
    // so it must remain read-only: never route/remove/clear the store.
    expect(routeFlutter).not.toHaveBeenCalled();
    expect(removeFlutterRoute).not.toHaveBeenCalled();
    expect(clearFlutterRoutes).not.toHaveBeenCalled();
    expect(listFlutterRoutes).toHaveBeenCalledOnce();
    expect(active).toMatchObject([
      { endpoint: '/v1/token', method: 'GET', ruleName: 'success' },
      { endpoint: '/v1/profile', method: 'POST', ruleName: '(external)' },
    ]);
  });

  it('getActiveRules skips routes with no resolvable method', async () => {
    const service = new SandboxService();
    const listFlutterRoutes = vi.fn().mockResolvedValue([
      { id: 'no-method', path: '/v1/whatever' },
    ]);

    const active = await service.getActiveRules({ mock: { listFlutterRoutes } } as any);

    expect(active).toEqual([]);
  });
});

function mockRule(ruleName: string): MockRuleEntry {
  return {
    kind: 'rule',
    uri: Uri.file('/tmp/token.json'),
    endpoint: '/v1/token',
    method: 'GET',
    rule: { name: ruleName, status: 200, body: { ok: true } },
    isDefault: false,
  };
}

function httpReadySendRequest(routes: Array<{ method: string; path: string }>) {
  return vi.fn().mockImplementation(async (method: string) => {
    if (method === 'ext.fliwright.mock.debugState') {
      return {
        mode: 'http',
        serverPort: 12345,
        routes,
      };
    }
    return { routes };
  });
}

function vmExtensionResult(response: unknown) {
  return {
    type: '_ExtensionType',
    response: JSON.stringify(response),
  };
}

function discovery(): MockDiscoveryResult {
  return {
    root: Uri.file('/tmp/.fliwright/mocks'),
    indexUri: Uri.file('/tmp/.fliwright/mocks/mock-index.json'),
    endpoints: [
      {
        kind: 'endpoint',
        uri: Uri.file('/tmp/token.json'),
        indexed: true,
        defaultRule: 'error',
        endpointFile: {
          version: 1,
          name: 'Token',
          method: 'GET',
          endpoint: '/v1/token',
          rules: [
            { name: 'success', status: 200 },
            { name: 'error', status: 500 },
          ],
        },
      },
    ],
    invalid: [
      {
        kind: 'invalid',
        uri: Uri.file('/tmp/bad.json'),
        label: 'bad.json',
        error: 'bad json',
      },
    ],
  };
}
