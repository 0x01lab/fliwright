import { readFile, realpath } from 'node:fs/promises';
import { basename, relative, resolve, isAbsolute, sep } from 'node:path';
import { z } from 'zod';
import { editorTestLaunch } from '@fliwright/server';
import { CliError } from '../CommandRegistry.js';
import { resetTestApp } from './GoHome.js';
import { runCommand, type RunOptions } from '../commands/run.js';
import { runWithManagedApp, type RetainedRunApp } from '../RunWithManagedApp.js';
import { createVitestScriptConfig, usesVitestScript } from './VitestScriptConfig.js';
import { buildRunEnv, runCommand as runProcess, VitestRunner } from './VitestRunner.js';

const text = z.string().min(1).optional();
export const testAppFinish = z.enum(['reset-home', 'keep-alive']).optional().describe('Return a reusable app home after testing or keep its final screen.');
const options = z.object({
  test: text, testName: text, vmUrl: text, runsRoot: text, deviceId: text, target: text,
  flutterArgs: z.array(z.string()).optional(), keepAppAlive: z.boolean().optional(), selfManagedApp: z.boolean().optional(),
  runId: z.string().regex(/^[\w][\w .-]{0,179}$/).optional(),
});
export type Progress = { type: 'test'; value: import('../VitestProgress.js').TestProgress }
  | { type: 'operation'; value: import('../VitestProgress.js').OperationProgress }
  | { type: 'homeReset' }
  | { type: 'device'; value: string }
  | { type: 'diagnostic' | 'stdout' | 'stderr'; value: unknown };

function runProgress(progress: (event: Progress) => void) {
  return {
    onTestProgress: (value: import('../VitestProgress.js').TestProgress) => progress({ type: 'test', value }),
    onOperationProgress: (value: import('../VitestProgress.js').OperationProgress) => progress({ type: 'operation', value }),
    onDiagnosticProgress: (value: unknown) => progress({ type: 'diagnostic', value }),
  };
}

/** One completion point for server test jobs, before the worker publishes the result. */
export async function runProjectTests(params: RunOptions & {
  cwd: string; signal: AbortSignal; keepAppAlive?: boolean; target?: string; flutterArgs?: string[];
  testAppFinish?: z.infer<typeof testAppFinish>;
}, progress?: (event: Progress) => void, editor?: { runId?: string; retain: (app: RetainedRunApp) => void }) {
  let endpoint: string | undefined;
  const deps = {
    runId: editor?.runId, ...(progress && runProgress(progress)),
    onVmResolved: (url: string) => { endpoint = url; },
  };
  const { deviceId, vmUrl, signal, cwd } = params;
  if (deviceId) progress?.({ type: 'device', value: deviceId });
  const managed = deviceId && !params.selfManagedApp;
  const result = managed
    ? await runWithManagedApp({ ...params, deviceId }, {
      ...deps, onRetainedApp: editor?.retain,
      editorLaunch: editor && !params.target ? await editorTestLaunch(cwd, deviceId) : undefined,
    })
    : await runCommand({ ...params, scenarioMode: 'attach' }, {
      ...deps, ...(vmUrl || editor ? { resolveVmUrl: async () => vmUrl ?? null } : {}),
    });
  if (endpoint && !params.selfManagedApp && (!managed || params.keepAppAlive) && params.testAppFinish !== 'keep-alive'
      && !signal.aborted && result.status !== 'interrupted' && (result.passedTests || result.failedTests)) {
    progress?.({ type: 'homeReset' });
    result.homeReset = await resetTestApp(cwd, endpoint, signal);
  }
  return result;
}

export async function executeProject(cwd: string, command: string, input: unknown, signal: AbortSignal,
    progress: (event: Progress) => void, retain: (app: RetainedRunApp) => void) {
  if (command === 'run') {
    const { test, runId, ...rest } = options.extend({ testAppFinish }).strict().parse(input);
    return runProjectTests({ ...rest, cwd, signal, testPattern: test, print: false }, progress, { runId, retain });
  }
  const {file, vmUrl, runsRoot, runId} = options.extend({file:z.string().min(1)}).strict().parse(input);
  const root = await realpath(cwd);
  const absolute = await realpath(resolve(root,file));
  const script = relative(root,absolute);
  if (script === '..' || script.startsWith('..' + sep) || isAbsolute(script) || !/\.[cm]?[jt]s$/i.test(script)) {
    throw new CliError('INVALID_INPUT','Choose a project script.',2);
  }
  const params = { workspaceRoot:{fsPath:cwd}, testFile:{fsPath:absolute}, vmServiceUrl:vmUrl, runsRoot, runId, signal };
  const redact = (s: string) => vmUrl ? s.replaceAll(vmUrl, '[redacted]') : s;
  if (usesVitestScript(script, await readFile(absolute,'utf8'))) {
    const config = await createVitestScriptConfig(script,cwd);
    try {
      const result = await new VitestRunner().run({...params,...runProgress(progress),configPath:config.path});
      return JSON.parse(redact(JSON.stringify(result)));
    } finally { await config.cleanup(); }
  }
  const start = Date.now();
  const env = {...buildRunEnv(params), FLIWRIGHT_PROJECT_ROOT:cwd};
  const result = await runProcess(process.execPath,[absolute],cwd,env,signal);
  const stdout = redact(result.stdout);
  const stderr = redact(result.stderr);
  if (stdout) progress({type:'stdout',value:stdout});
  if (stderr) progress({type:'stderr',value:stderr});
  const duration = Date.now() - start;
  const passed = result.exitCode === 0;
  return {runId, passed, duration, stdout, stderr, totalTests:1, passedTests:Number(passed),failedTests:Number(!passed),
    results:[{name:basename(file),passed,duration,error:passed ? undefined : stderr || stdout || 'Script exited with ' + result.exitCode}]};
}
