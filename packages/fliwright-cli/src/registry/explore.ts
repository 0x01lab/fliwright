import { z } from 'zod';
import { registerNotebook } from './notebook.js';
import type { CommandRegistry } from '../CommandRegistry.js';
import { checkAgentCommand, checkAgentInput } from '../commands/check-agent.js';
import { discoveryFlags, optionalAccess } from '../commands/discovery-access.js';
import { delegateInput, explorationDelegateCommand } from '../commands/exploration-delegate.js';
import { explorationPathCommand, pathInput } from '../commands/exploration-path.js';
import { explorationHandoffCommand, explorationReviewCommand, handoffInput, reviewInput, planInput, planMapCommand, sourcePlanCommand } from '../commands/exploration-plan.js';
import { controlRobot, replay, start, submit, taskId } from '../session/RobotSession.js';

export function registerExplore(registry: CommandRegistry) {
  registerNotebook(registry);
  registry.add({ path: 'explore.check-agent', description: 'Check the selected Agent with a synthetic navigation or image comparison task',
    input: checkAgentInput, effects: ['optional-model'], execute: checkAgentCommand });
  registry.add({ path: 'explore.plan', description: 'Inventory Dart pages and review candidate paths before connecting a device',
    input: planInput, effects: ['whitebox-source-analysis', 'trusted-project-import', 'optional-model', 'local-discovery-evidence'],
    execute: sourcePlanCommand });
  registry.add({ path: 'explore.handoff', description: 'Summarize source coverage and prepare a local Agent review prompt',
    input: handoffInput,
    effects: ['whitebox-source-analysis', 'trusted-project-import'], execute: explorationHandoffCommand });
  registry.add({ path: 'map.plan', description: 'Compare the reviewed source map with Robot observations across scenarios',
    input: z.object({ ...discoveryFlags, planId: taskId }), effects: [], execute: planMapCommand });
  const effects = ['whitebox-source-analysis', 'trusted-project-import', 'local-worker', 'app', 'local-discovery-evidence', 'local-discovery-overlay'];
  registry.add({ path: 'explore.path', description: 'Verify an ordered path in an open session and update the source map',
    input: pathInput, effects, execute: explorationPathCommand });
  registry.add({ path: 'explore.delegate', description: 'Delegate a source map exploration goal to one Codex session',
    input: delegateInput, effects: [...effects, 'optional-model'], execute: explorationDelegateCommand });
  registry.add({ path: 'explore.review', description: 'Review a batch of source and Robot evidence with the configured Agent and optionally run approved steps',
    input: reviewInput, effects: [...effects, 'optional-model'], execute: explorationReviewCommand });
  registry.add({ path: 'explore.start', description: 'Start bounded Robot, Hybrid or Agent exploration', input: start, effects: [...effects, 'optional-model'],
    execute: (input, context) => submit(input, context) });
  registry.add({ path: 'explore.replay', description: 'Replay an observed path to a surface', input: replay, effects,
    execute: (input, context) => submit({ ...input, scope: 'replay' }, context) });
  for (const command of ['status', 'pause', 'resume', 'stop'] as const) {
    registry.add({ path: `explore.${command}`, description: `Robot task ${command}`, input: z.object({ taskId, ...optionalAccess }),
      effects: command === 'status' ? [] : ['session-state'], execute: (input, context) => controlRobot(command, input.taskId, context, input) });
  }
}
