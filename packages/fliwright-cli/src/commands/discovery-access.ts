import { discoveryModeAllowed, readDiscoveryWorkspace, resolveFliwrightProjectRoot, type DiscoveryAccess } from '@fliwright/core';
import { z } from 'zod';
import { CliError } from '../CommandRegistry.js';

export const discoveryFlags = { mode: z.enum(['blackbox', 'whitebox']), trustProject: z.boolean().optional() };
export const optionalAccess = { ...discoveryFlags, mode: discoveryFlags.mode.default('blackbox') };

export function checkedAccess(input: DiscoveryAccess, sourceRequired = false): DiscoveryAccess {
  if (!discoveryModeAllowed(input) || (sourceRequired && input.mode !== 'whitebox')) {
    throw new CliError('DISCOVERY_MODE_DENIED', 'Source analysis requires --mode whitebox and --trust-project.', 2);
  }
  return { mode: input.mode, trustProject: input.trustProject };
}

export function discoveryWorkspace(cwd: string | undefined, input: DiscoveryAccess, signal?: AbortSignal) {
  return readDiscoveryWorkspace(resolveFliwrightProjectRoot(cwd), signal, checkedAccess(input));
}
