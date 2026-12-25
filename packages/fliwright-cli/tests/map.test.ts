import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { executeCli } from '../src/index.js';

it('imports a local blackbox trace and requires explicit approval of the selected preview', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'map-cli-'));
  const cwd = join(scratch, 'project');
  const context = { mode: 'blackbox', runId: 'run', buildId: 'build', scenarioId: 'member' };
  const frame = { context, stateId: 'ready', viewId: 'main', viewport: { width: 320, height: 640 } };
  const bundle = { schemaVersion: 1, catalog: { targets: [{ id: 'button', surfaceId: 'assets' }],
    actions: [{ id: 'tap', targetId: 'button', kind: 'tap' }], candidates: [{ destinationHint: 'private' }] },
    observations: [{ ...frame, frameId: 'start', id: 'before', surfaceId: 'assets', targets: [
      { targetId: 'button', actions: [{ actionId: 'tap', availability: 'available' }] }] },
    { ...frame, frameId: 'end', id: 'after', surfaceId: 'history', targets: [] }],
    trace: { id: 'demo', runId: 'run', source: 'manual', attempts: [
      { id: 'one', actionId: 'tap', beforeId: 'before', afterId: 'after', outcome: 'transition' }] } };
  const run = async (...args: string[]) => {
    const result = await executeCli(['map', ...args, '--cwd', cwd, '--json']);
    return { ...JSON.parse(result.stdout), exitCode: result.exitCode };
  };
  vi.stubEnv('FLIWRIGHT_RUNTIME_ROOT', join(scratch, 'runtime'));
  try {
    await mkdir(cwd);
    await writeFile(join(scratch, 'trace.json'), JSON.stringify(bundle));
    const rebuild = () => run('rebuild', '--trace', '../trace.json');
    const first = await rebuild();
    expect(first).toMatchObject({ ok: true, data: { surfaces: 2, transitions: 1, pendingCount: 6 } });
    expect((await rebuild()).data).toEqual(first.data);
    expect((await run('summary')).data).toEqual(first.data);
    expect(await run('surfaces')).toMatchObject({ data: { surfaces: [{ id: 'assets' }, { id: 'history' }] } });
    expect(await run('path', '--from', 'assets', '--to', 'history')).toMatchObject({ data: { status: 'found' } });
    expect(await run('path', '--from', 'history', '--to', 'assets')).toMatchObject({ data: { reason: 'no-observed-path' } });
    expect(await run('diff', '--head', 'HEAD')).toMatchObject({ exitCode: 2 });
    expect(await run('history', '--surface', 'assets')).toMatchObject({ data: { reason: 'no-git' } });
    const { data: { pending } } = await run('changes');
    const edge = pending.find((change: { after: { kind: string } }) => change.after.kind === 'transition');
    expect(await run('apply', '--change', edge.id, '--dry-run')).toMatchObject({ exitCode: 4, data: { reason: 'missing-dependency' } });
    const { data: plan } = await run('apply', '--change', edge.id, '--change', JSON.stringify(edge.dependsOn), '--dry-run');
    expect(plan.files[0].path).toBe('manifest.json');
    expect(await run('apply', '--preview', plan.previewId)).toMatchObject({ exitCode: 4, data: { reason: 'approval-required' } });
    expect(await readdir(cwd)).toEqual([]);
    const approve = () => run('apply', '--preview', plan.previewId, '--approve');
    const result = await approve();
    expect(result).toMatchObject({ exitCode: 0, data: { status: 'applied' } });
    expect((await approve()).data).toEqual(result.data);
    const remaining = (await run('changes')).data.pending;
    expect(remaining).toHaveLength(2);
    expect(await run('discard', '--change', remaining[0].id)).toMatchObject({ data: { status: 'discarded' } });
    expect(await rebuild()).toMatchObject({ data: { pendingCount: 1, discardedCount: 1 } });
  } finally {
    vi.unstubAllEnvs();
    await rm(scratch, { recursive: true, force: true });
  }
}, 20000);
