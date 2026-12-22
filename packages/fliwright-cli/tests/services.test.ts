import { expect, it } from 'vitest';
import { createRegistry, executeCli } from '../src/index.js';

it('registers both managed services with start, status and stop', () => {
  const registry = createRegistry();
  for (const role of ['cloud', 'worker']) for (const action of ['start', 'status', 'stop']) {
    const command = registry.definitions.get(`${role}.${action}`);
    expect(command).toBeDefined();
    expect(command!.effects.length === 0).toBe(action === 'status');
  }
  expect(Object.keys(registry.definitions.get('worker.start')!.input.shape)).toEqual(['server', 'codeStdin']);
});

it.each([
  ['cloud', '--port', '65536'], ['cloud', '--port', '0'], ['cloud', '--port', '1.5'],
  ['cloud', '--gitlab', 'https://gitlab.example.org'], ['cloud', '--gitlab', 'foo.local'],
  ['worker', '--server', 'https://example.org'], ['worker', '--code-stdin'],
  ['worker', '--server', 'http://example.org', '--code-stdin'],
  ['worker', '--server', 'https://example.org?arg=1', '--code-stdin'],
])('rejects invalid %s start %s %s before installation', async (role, ...args) => {
  const result = await executeCli([role, 'start', ...args, '--json']);
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).error.code).toBe('INVALID_INPUT');
});
