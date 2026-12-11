import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { doctorCommand } from '../src/commands/doctor.js';
import { executeCli } from '../src/index.js';

vi.mock('../src/vm-discovery.js', () => ({ resolveVmUrl: async () => null }));

let project: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'fliwright-doctor-playwright-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(project, { recursive: true, force: true });
});

async function installFixture(body: string): Promise<void> {
  const adapter = join(project, 'node_modules', '@fliwright', 'target-playwright');
  await mkdir(adapter, { recursive: true });
  await writeFile(join(adapter, 'package.json'), JSON.stringify({ type: 'module', exports: { import: './index.js' } }));
  await writeFile(join(adapter, 'index.js'), `export async function probePlaywrightBrowser() { ${body} }`);
}

it('reports a missing Chromium binary as a failed Playwright check in strict mode', async () => {
  await installFixture(`throw new Error("browserType.launch: Executable doesn't exist at /cache/chromium_headless_shell-1200/chrome");`);
  const result = await executeCli(['doctor', '--cwd', project, '--strict', '--json']);
  expect(result.exitCode).toBe(3);
  expect(JSON.parse(result.stdout).data.checks).toContainEqual(expect.objectContaining({
    name: 'Playwright browser',
    required: true,
    status: 'failed',
    message: expect.stringMatching(/chromium_headless_shell-1200.*playwright-core install chromium/),
  }));
});

it('runs the project adapter probe with the selected channel in the same environment', async () => {
  vi.stubEnv('FLIWRIGHT_PLAYWRIGHT_CHANNEL', 'chrome');
  await installFixture(`if (process.env.FLIWRIGHT_PLAYWRIGHT_CHANNEL !== 'chrome') throw new Error('wrong channel');
    return { channel: 'chrome', version: '143.0.0.1' };`);
  const checks = await doctorCommand(project, { print: false });
  expect(checks).toContainEqual(expect.objectContaining({
    name: 'Playwright browser', passed: true, message: expect.stringMatching(/chrome.*143\.0\.0\.1/i),
  }));
});

it('leaves the check optional for Flutter-only projects and can require the adapter explicitly', async () => {
  const run = (options: string[]) => executeCli(['doctor', '--cwd', project, '--json', ...options]);
  const skipped = await run([]);
  expect(JSON.parse(skipped.stdout).data.checks).toContainEqual(expect.objectContaining({
    name: 'Playwright browser', required: false, status: 'skipped',
  }));
  const required = await run(['--playwright', '--strict']);
  expect(required.exitCode).toBe(3);
  expect(JSON.parse(required.stdout).data.checks).toContainEqual(expect.objectContaining({
    name: 'Playwright browser', required: true, status: 'failed',
    message: expect.stringContaining('@fliwright/target-playwright'),
  }));
});

it('reports a missing adapter when it is declared by the project', async () => {
  await writeFile(join(project, 'package.json'), JSON.stringify({
    devDependencies: { '@fliwright/target-playwright': '0.1.1' },
  }));
  const checks = await doctorCommand(project, { print: false });
  expect(checks).toContainEqual(expect.objectContaining({
    name: 'Playwright browser', passed: false, required: true,
    message: expect.stringContaining('Install the project'),
  }));
});
