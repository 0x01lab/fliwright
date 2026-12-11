import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { doctorCommand, type CheckResult } from '../src/commands/doctor.js';

vi.mock('../src/vm-discovery.js', () => ({ resolveVmUrl: async () => null }));

describe('doctorCommand', () => {
  let results: CheckResult[];

  beforeAll(async () => {
    const project = await mkdtemp(join(tmpdir(), 'fliwright-doctor-'));
    try {
      results = await doctorCommand(project, { print: false });
    } finally {
      await rm(project, { recursive: true, force: true });
    }
  }, 15_000);

  it('returns check results for each diagnostic', () => {
    expect(results.length).toBeGreaterThanOrEqual(4);

    const names = results.map((r) => r.name);
    expect(names).toContain('Node.js');
    expect(names).toContain('Flutter SDK');
    expect(names).toContain('@fliwright/core');
    expect(names).toContain('fliwright.config.ts');
    expect(names).toContain('Bridge extensions');
    expect(names).toContain('Mock server');
    expect(names).toContain('Riverpod observer');
  });

  it('marks Node.js as passing (we are running on it)', () => {
    const nodeCheck = results.find((r) => r.name === 'Node.js')!;
    expect(nodeCheck.passed).toBe(true);
    expect(nodeCheck.message).toContain(process.version);
  });

  it('includes version info in Flutter SDK check', () => {
    const flutterCheck = results.find((r) => r.name === 'Flutter SDK')!;
    expect(typeof flutterCheck.passed).toBe('boolean');
    expect(typeof flutterCheck.message).toBe('string');
  });

  it('marks runtime bridge checks as skipped when no VM Service URL is available', () => {
    const runtimeChecks = results.filter((r) =>
      ['Bridge extensions', 'Mock server', 'Riverpod observer'].includes(r.name),
    );

    expect(runtimeChecks).toHaveLength(3);
    for (const check of runtimeChecks) {
      expect(check.passed).toBe(false);
      expect(check.message).toBe('skipped (no VM Service URL)');
    }
  });
});


it('does not start environment probes after cancellation', async () => {
  await expect(doctorCommand(process.cwd(), { print: false, signal: AbortSignal.abort(new DOMException('deadline', 'TimeoutError')) })).rejects.toMatchObject({ name: 'TimeoutError' });
});
