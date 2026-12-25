import type { AiCliAdapterOptions } from '@fliwright/core';
import { z } from 'zod';
import { CliError } from '../CommandRegistry.js';

const text = z.string().trim().min(1);
export const agentFlags = {
  agent: z.enum(['codex', 'claude', 'custom-cli']).optional(),
  agentModel: text.optional(),
  agentCommand: text.optional(),
  agentArg: z.array(z.string()).optional(),
};

const selection = z.object(agentFlags);
type Selection = z.infer<typeof selection>;

/** Resolve only the command chosen by this request, including in a reused session worker. */
export function explorationAgent(input: Selection, required: boolean): AiCliAdapterOptions | undefined {
  const { agent, agentModel, agentCommand, agentArg } = input;
  if (!required) {
    if (agent || agentModel || agentCommand || agentArg) {
      throw new CliError('INVALID_INPUT', 'Use Agent options with explore plan --share-source, explore review or explore start --strategy agent|hybrid.', 2);
    }
    return;
  }
  if (!agent) throw new CliError('INVALID_INPUT', 'Select --agent codex, claude or custom-cli for this request.', 2);
  if (agent === 'custom-cli') {
    if (!agentCommand) throw new CliError('INVALID_INPUT', 'Use --agent-command with --agent custom-cli.', 2);
    if (agentModel) throw new CliError('INVALID_INPUT', 'Pass custom model arguments with --agent-arg.', 2);
    return { provider: agent, command: agentCommand, args: agentArg };
  }
  if (agentArg) throw new CliError('INVALID_INPUT', '--agent-arg requires --agent custom-cli.', 2);
  const args = agent === 'codex' ? ['exec', '--json'] : ['--print', '--tools', ''];
  if (agentModel) args.push('--model', agentModel);
  return { provider: agent, command: agentCommand ?? agent, args };
}
