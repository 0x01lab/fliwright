import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { robotDirectory, runAppMap, type DiscoveryAccess } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandContext } from '../CommandRegistry.js';
import type { CliRunResult } from '../reporter.js';
import type { GenerateTestParamsSchema } from '../registry/generation-schema.js';
import { discoveryWorkspace } from './discovery-access.js';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const receipt = z.object({ buildId: z.string(), scenarioId: z.string(), surfaceId: z.string(), to: z.string(),
  testName: z.string(), evidenceIds: z.array(z.string()).min(1), codeHash: z.string(),
  steps: z.array(z.object({ evidenceId: z.string(), attemptId: z.string() })).min(1) });

async function publish(path: string, contents: string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
  try { await link(temporary, path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (await readFile(path, 'utf8') !== contents) throw new CliError('FILE_CONFLICT', 'Choose a new file for the path test.', 4);
  } finally { await rm(temporary, { force: true }); }
}

export async function generatePathTest(input: z.infer<typeof GenerateTestParamsSchema>, context: CommandContext) {
  const { from, to, scenario, buildId, outputFile, preview, approve, reject } = input;
  if (!from || !to || !scenario || !buildId || input.source || input.snapshot || input.refs || (approve && reject) ||
    ((approve || reject) && (!preview || !outputFile))) {
    throw new CliError('INVALID_INPUT', 'Supply a recorded --from, --to, --scenario and --build-id. Decisions require --output-file and --preview.', 2);
  }
  const workspace = await discoveryWorkspace(context.cwd, { ...input, mode: input.mode ?? 'blackbox' }, context.signal);
  const { projectRoot } = workspace;
  const path = await runAppMap(projectRoot, { command: 'path', from, to, scenarioId: scenario, buildId }, context.signal, workspace);
  if (!('steps' in path) || !path.steps?.length || path.steps.some(step => !step.context.environmentId)) {
    throw new CliError('PATH_UNAVAILABLE', 'Record a path for this build, environment and scenario.', 4);
  }
  const file = outputFile && resolve(await realpath(context.cwd), outputFile);
  const local = file && relative(projectRoot, file);
  if (file && (!local || isAbsolute(local) || local.startsWith(`..${sep}`) || !local.endsWith('.test.ts'))) {
    throw new CliError('INVALID_INPUT', 'Use a project-relative .test.ts file.', 2);
  }
  let parent = file;
  while (parent && parent !== projectRoot) {
    const stat = await lstat(parent).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat?.isSymbolicLink()) throw new CliError('FILE_CONFLICT', 'Linked test paths are unavailable.', 4);
    parent = dirname(parent);
  }
  const testName = input.testName ?? `Replay ${from} to ${to}`;
  const lines = ["import { replayDiscoveryStep } from '@fliwright/core';", "import { test } from '@fliwright/vitest';", "import { expect } from 'vitest';", '',
    `test.scenario(${JSON.stringify(scenario)})(${JSON.stringify(testName)}, async ({ driver }) => {`];
  for (const [index, step] of path.steps.entries()) {
    const { environmentId } = step.context;
    const start = { surfaceId: step.fromSurfaceId, stateId: step.fromStateId, environmentId };
    const end = { surfaceId: step.toSurfaceId, stateId: step.toStateId, environmentId };
    lines.push(`  const step${index + 1} = await replayDiscoveryStep(driver, ${JSON.stringify(start)}, ${JSON.stringify(step.actionId)}, ${JSON.stringify(buildId)});`,
      `  expect(step${index + 1}).toEqual(${JSON.stringify(end)});`);
  }
  const testCode = [...lines, '});', ''].join('\n');
  const binding = { testName, scenarioId: scenario, buildId, surfaceId: from, to,
    steps: path.steps.map(({ evidenceId, attemptId }) => ({ evidenceId, attemptId })),
    evidenceIds: path.steps.map(step => step.evidenceId), codeHash: hash(testCode) };
  const previewId = hash([workspace, local, binding]);
  if (preview && preview !== previewId) throw new CliError('STALE_PREVIEW', 'Path or output changed. Review the new preview.', 4);
  const draft = { testName, testCode, previewId, diff: { file: local, before: null, after: testCode }, evidenceIds: binding.evidenceIds };
  if (!approve || !file) return { ...draft, status: reject ? 'rejected' : 'preview' };
  const directory = await robotDirectory(workspace);
  await publish(file, testCode);
  await publish(join(directory, `candidate-${hash([file, binding.codeHash])}.json`), JSON.stringify(binding));
  return { ...draft, status: 'approved', testFile: file };
}

export async function bindPathRun(input: Partial<DiscoveryAccess> & { buildId: string; test?: string; scenario?: string }, context: CommandContext) {
  if (!input.test) throw new CliError('INVALID_INPUT', 'Use --build-id with an approved --test file.', 2);
  const workspace = await discoveryWorkspace(context.cwd, { ...input, mode: input.mode ?? 'blackbox' }, context.signal);
  const directory = await robotDirectory(workspace);
  const file = await realpath(resolve(context.cwd, input.test));
  const codeHash = hash(await readFile(file, 'utf8'));
  const path = join(directory, `candidate-${hash([file, codeHash])}.json`);
  const parsed = receipt.safeParse(JSON.parse(await readFile(path, 'utf8')));
  if (!parsed.success) throw new CliError('CANDIDATE_MISMATCH', 'Regenerate and approve the path test to bind its build and trace steps.', 4);
  const candidate = parsed.data;
  if (candidate.buildId !== input.buildId || candidate.codeHash !== codeHash || (input.scenario && input.scenario !== candidate.scenarioId)) {
    throw new CliError('CANDIDATE_MISMATCH', 'Check the approved test, build and scenario.', 4);
  }
  return async (result: CliRunResult) => {
    const { reportPath, runId } = result.artifacts ?? {};
    const current = await discoveryWorkspace(context.cwd, workspace, context.signal);
    const test = result.results.find(item => item.name.trim() === candidate.testName);
    if (!test?.file || await realpath(resolve(context.cwd, test.file)) !== file) return;
    if (!test || !reportPath || !runId || !['passed', 'failed'].includes(test.status ?? '') || hash(current) !== hash(workspace) ||
      hash(await readFile(file, 'utf8')) !== codeHash) return;
    const status = result.passed && test.passed ? 'locally-verified' : 'failed';
    const verification = { ...candidate, status, reportPath, runId, reportHash: hash(await readFile(reportPath, 'utf8')) };
    await publish(join(directory, `verification-${hash(verification)}.json`), JSON.stringify(verification));
  };
}
