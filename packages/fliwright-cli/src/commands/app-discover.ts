import { captureDiscoveryScreenshot, discoverInteractions, DiscoveryProtocolError, type InteractionDiscovery, associateSource, indexDiscoverySource, type DiscoveryAccess, saveDiscovery } from '@fliwright/core';
import { withAppSession, type AppSessionDeps, type AppSessionOptions } from '../capabilities/session.js';
import { CliError } from '../CommandRegistry.js';

import { discoveryWorkspace } from './discovery-access.js';

type DiscoveryOptions = DiscoveryAccess & AppSessionOptions & NonNullable<InteractionDiscovery['context']> & {
  includeScreenshot?: boolean;
};

export async function appDiscoverCommand(options: DiscoveryOptions, deps?: AppSessionDeps) {
  const workspace = await discoveryWorkspace(options.cwd, options, options.signal);
  const source = workspace.mode === 'whitebox' ? await indexDiscoverySource(workspace, options.buildId, options.signal) : undefined;
  const { observation, capture } = await withAppSession({ ...options, skipProjectConfig: true }, async ({ driver }) => {
    try {
      const send = (method: string, params: Record<string, unknown>) => driver.sendRequest(method, params);
      const { buildId, scenarioId, stateId } = options;
      const observation = await discoverInteractions(send, { buildId, scenarioId, stateId }, options.includeScreenshot);
      const capture = options.includeScreenshot ? await captureDiscoveryScreenshot(send, observation).catch(() => {
        options.signal?.throwIfAborted();
        return undefined;
      }) : undefined;
      return { observation: source ? associateSource(observation, source) : observation, capture };
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason;
      if (error instanceof DiscoveryProtocolError) {
        throw new CliError(`DISCOVERY_${error.code.replaceAll('-', '_').toUpperCase()}`, error.message, 3);
      }
      if (error instanceof Error && /-32601|method not found|extension.*not (registered|found)/i.test(error.message)) {
        throw new CliError('DISCOVERY_BRIDGE_UNAVAILABLE', 'The connected Flutter Bridge does not expose discovery.', 3);
      }
      throw error;
    }
  }, deps).catch(error => {
    if (options.signal?.aborted || error instanceof CliError) throw error;
    throw new CliError('DISCOVERY_BRIDGE_UNAVAILABLE', 'Unable to observe a Flutter Bridge at the selected endpoint.', 3);
  });
  const overlay = await saveDiscovery(workspace, observation, { signal: options.signal, capture }).catch(error => {
    if (options.signal?.aborted) throw options.signal.reason;
    throw new CliError('DISCOVERY_STORAGE_ERROR', error instanceof Error ? error.message : String(error), 4);
  });
  return { ...observation, overlay, ...(options.includeScreenshot && !capture && { screenshotStatus: 'frame-unavailable' }) };
}
