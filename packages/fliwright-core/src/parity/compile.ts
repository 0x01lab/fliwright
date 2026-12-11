import type { ParityCase, ParityFixture, ParityTargetContract, TargetAdapter, TargetRole } from './contracts.js';
import { parityRoles, validateParityRule } from './compare.js';

function validateId(id: string, name: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) throw new Error(`Invalid parity ${name}: ${id}`);
}

function validateTargetRole(role: string, stepId: string): void {
  if (role !== 'reference' && role !== 'candidate') throw new Error(`Invalid target role for parity step ${stepId}`);
}

function validateIds(ids: readonly string[], name: string): void {
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate parity ${name}`);
  for (const id of ids) validateId(id, name);
}

function validateTimeout(timeout?: number): void {
  if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)) {
    throw new Error('Parity timeouts must be positive timer-safe milliseconds');
  }
}

export function defineParityCase<const T extends ParityCase>(definition: T): T {
  validateId(definition.id, 'case ID');
  validateId(definition.version, 'case version');
  if (definition.execution !== undefined && definition.execution !== 'mirrored' && definition.execution !== 'ordered') {
    throw new Error('Unknown parity execution mode');
  }
  if (definition.execution !== 'ordered' && definition.steps.some(step => step.kind === 'wait' || step.kind === 'action' && step.target)) {
    throw new Error('Targeted actions and waits require ordered parity execution');
  }
  validateTimeout(definition.openTimeoutMs);
  validateTimeout(definition.readinessTimeoutMs);
  validateTimeout(definition.cleanupTimeoutMs);
  validateIds(definition.steps.map(step => step.id), 'step IDs');
  if (!definition.steps.some(step => step.kind === 'checkpoint')) throw new Error('Parity requires a checkpoint');
  for (const step of definition.steps) {
    validateTimeout(step.timeoutMs);
    if (step.kind === 'action') {
      validateId(step.action, 'action');
      if (step.target) validateTargetRole(step.target, step.id);
      continue;
    }
    if (step.kind === 'wait') {
      validateTargetRole(step.target, step.id);
      continue;
    }
    if (!step.fields.length) throw new Error(`Parity checkpoint ${step.id} requires fields`);
    validateIds(step.fields.map(field => field.id), 'field IDs');
    for (const field of step.fields) {
      validateId(field.observation, 'observation');
      validateIds(field.dependsOn, 'input dependencies');
      validateParityRule(field.rule);
      if (field.rule.kind === 'decimal' && field.expected !== undefined) {
        validateParityRule({ kind: 'decimal', tolerance: String(field.expected).replace(/^[+-]/, '') });
      }
    }
  }
  return definition;
}

export function validateParityBindings(
  definition: ParityCase,
  targets: Record<TargetRole, ParityTargetContract>,
  fixture: ParityFixture,
): void {
  defineParityCase(definition);
  validateId(fixture.id, 'fixture ID');
  validateId(fixture.version, 'fixture version');
  if (!fixture.flutterScenario.trim()) throw new Error('Parity fixture requires a Flutter scenario');
  for (const role of parityRoles) {
    const target = targets[role];
    for (const step of definition.steps) {
      if (step.kind === 'action') {
        if (step.target && step.target !== role) continue;
        if (!Object.hasOwn(target.actions, step.action) || !target.actions[step.action](step.args)) {
          throw new Error(`Missing action or invalid arguments for ${role}/${step.action}`);
        }
      } else if (step.kind === 'wait') continue;
      else for (const field of step.fields) {
        if (!target.observations.has(field.observation)) throw new Error(`Missing observation ${role}/${field.observation}`);
      }
    }
  }
}

export function compileParityCase(definition: ParityCase, targets: Record<TargetRole, TargetAdapter>, fixture: ParityFixture) {
  validateParityBindings(definition, targets, fixture);
  for (const target of Object.values(targets)) {
    if (target.contractVersion !== 1) throw new Error('Unsupported parity target contract');
  }
  return { definition, targets, fixture };
}

export type CompiledParityCase = ReturnType<typeof compileParityCase>;
