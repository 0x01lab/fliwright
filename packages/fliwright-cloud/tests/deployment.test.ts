import { expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

function buildTestCli(root: string) {
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  symlinkSync(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    join(root, 'node_modules'),
  );
  const source = fileURLToPath(new URL('../src', import.meta.url));
  const copy = (dir: string, prefix = '') => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'web') continue;
      const relative = join(prefix, entry.name);
      if (entry.isDirectory()) copy(join(dir, entry.name), relative);
      else if (entry.name.endsWith('.ts')) {
        const target = join(root, relative.replace(/\.ts$/, '.js'));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(
          target,
          ts.transpileModule(readFileSync(join(dir, entry.name), 'utf8'), {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ES2022,
            },
          }).outputText,
        );
      }
    }
  };
  copy(source);
}

it('runs the Cloud CLI without loading the host Worker runtime', () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-isolation-'));
  try {
    buildTestCli(root);
    writeFileSync(
      join(root, 'isolate.mjs'),
      `import { registerHooks } from 'node:module';
      registerHooks({ resolve(specifier, context, next) {
        if (['@fliwright/devices', '@fliwright/native', '@fliwright/tdd', '@fliwright/cloud-worker', '@fliwright/cli/run'].includes(specifier) || ['worker.js', 'WorkerAgent.js', 'executor.js', 'device-reporting.js'].includes(specifier.split('/').at(-1)))
          throw new Error('Cloud cannot load host runtime: ' + specifier);
        return next(specifier, context);
      }});`,
    );
    const output = execFileSync(
      process.execPath,
      [
        '--import',
        join(root, 'isolate.mjs'),
        join(root, 'main.js'),
        'hash-token',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, FLIWRIGHT_CLOUD_TOKEN: 'synthetic-cloud-token' },
      },
    );
    expect(output.trim()).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('includes every bundled CLI skill in the Docker build context', () => {
  const rules = readFileSync(new URL('../deploy/Dockerfile.dockerignore', import.meta.url), 'utf8').split('\n');
  const bundler = readFileSync(new URL('../../fliwright-cli/scripts/bundle-skills.mjs', import.meta.url), 'utf8');
  const skills = bundler.match(/for \(const name of \[(.*?)\]/)?.[1].match(/[a-z]+(?:-[a-z]+)+/g);
  expect(skills?.length).toBeGreaterThan(0);
  for (const name of skills!) expect(rules).toContain(`!.agents/skills/${name}/**`);
});

it('creates a valid GitLab request from the shipped pipeline example', async () => {
  const yaml = readFileSync(new URL('../deploy/gitlab-ci.example.yml', import.meta.url), 'utf8');
  const script = yaml.split("<<'JS'\n")[1].split('\n      JS')[0];
  const root = mkdtempSync(join(tmpdir(), 'cloud-ci-'));
  try {
    const commit = 'a'.repeat(40);
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, env: {
      CI_COMMIT_SHA: commit, CI_COMMIT_REF_NAME: 'main', CLOUD_PROJECT_ID: 'app', CLOUD_SUITE: 'smoke',
      CI_PIPELINE_URL: 'https://git.test/pipelines/1', CI_JOB_URL: 'https://git.test/jobs/2',
    } });
    const { submissionSchema } = await import('@fliwright/cloud-protocol');
    expect(submissionSchema.parse(JSON.parse(readFileSync(join(root, 'cloud-request.json'), 'utf8'))))
      .toMatchObject({ projectId: 'app', suite: 'smoke', commit, source: { branch: 'main' } });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('waits for the CI scan before submitting and never queues failed scans', () => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-submit-'));
  try {
    buildTestCli(root);
    const commit = 'a'.repeat(40);
    writeFileSync(join(root, 'request.json'), JSON.stringify({ projectId: 'app', suite: 'smoke', commit }));
    writeFileSync(join(root, 'client.json'), JSON.stringify({ serverUrl: 'https://cloud.test', tokenEnv: 'CI_TEST', pollMs: 500 }));
    writeFileSync(join(root, 'transport.mjs'), `
      import { appendFileSync } from 'node:fs';
      globalThis.fetch = async (url, options) => {
        const path = url.pathname;
        appendFileSync('calls.jsonl', JSON.stringify([options.method, path, options.headers['idempotency-key'], options.body && JSON.parse(options.body)]) + '\\n');
        if (path.endsWith('/scans')) return Response.json({ scanId: 'scan', status: 'queued' });
        if (path.endsWith('/scans/scan')) return Response.json({ scanId: 'scan', status: process.env.SCAN_STATUS });
        return Response.json({ id: 'submitted' });
      };`);
    const run = (status: string) => {
      writeFileSync(join(root, 'calls.jsonl'), '');
      const result = spawnSync(process.execPath, ['--import', './transport.mjs', 'main.js', 'submit', 'client.json', 'request.json', 'pipeline'], {
        cwd: root, encoding: 'utf8', timeout: 10000, env: { CI_TEST: 'synthetic-ci-credential', SCAN_STATUS: status },
      });
      const calls = readFileSync(join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      return { result, calls };
    };
    const { result, calls } = run('ready');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ id: 'submitted' });
    expect(calls).toEqual([
      ['POST', '/api/projects/app/scans', null, { commit }],
      ['GET', '/api/projects/app/scans/scan', null, null],
      ['POST', '/api/projects/app/requests', 'pipeline', { projectId: 'app', commit, suite: 'smoke', mode: 'suite', catalogId: 'scan' }],
    ]);
    const failed = run('failed');
    expect(failed.result.status).toBe(1);
    expect(failed.calls).toEqual(calls.slice(0, 2));
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30000);
