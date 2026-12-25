import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, realpath, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { RpcError, type Input } from '@fliwright/protocol';

const strings = z.array(z.string()).optional();
const options = z.object({ name: z.string().min(1), cwd: z.string().default('.'), program: z.string().default('lib/main.dart'),
  deviceId: z.string().optional(), flutterMode: z.string().default('debug'), args: strings, toolArgs: strings,
  env: z.record(z.string()).optional(), preLaunchTask: z.unknown(), postDebugTask: z.unknown(), envFile: z.unknown(), vmAdditionalArgs: strings });

function expand(value: string, root: string) {
  const result = value.replaceAll('${workspaceFolder}', () => root).replaceAll('${workspaceFolderBasename}', () => basename(root));
  if (result.includes('${') || result.includes('\0')) throw new RpcError('UNSUPPORTED_LAUNCH_VARIABLE', 2);
  return result;
}

function launchFlavor(root: string, toolArgs: string[] = []) {
  let value: string | undefined;
  for (let i = 0; i < toolArgs.length; i++) {
    const arg = toolArgs[i];
    if (arg === '--') break;
    // Flutter takes the last value when a single-value option appears more than once.
    if (arg === '--flavor') value = toolArgs[++i];
    else if (arg.startsWith('--flavor=')) value = arg.slice('--flavor='.length);
  }
  if (!value) return undefined;
  try {
    const flavor = expand(value, root);
    return flavor.trim() && !flavor.startsWith('-') && !/[\r\n]/.test(flavor) ? flavor : undefined;
  } catch {
    // Display metadata should still be available when a launch variable is invalid.
    return undefined;
  }
}

// Tokenize quoted strings before removing JSONC comments or trailing commas. Never evaluate project source.
function parse(source: string, root: string) {
  const json = source.replace(/^\uFEFF/, '').replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('/') ? ' ' : token).replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, token => token === ',' ? '' : token);
  const entries = z.object({ configurations: z.array(z.record(z.unknown())) }).parse(JSON.parse(json)).configurations;
  const counts = new Map<string, number>();
  return entries.filter(entry => entry.type === 'dart' && entry.request === 'launch').map(entry => {
    const config = options.parse(entry);
    const { name, cwd, program, flutterMode, deviceId } = config;
    const key = JSON.stringify([name, cwd, program]);
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    const revision = createHash('sha256').update(JSON.stringify([config, occurrence])).digest('hex');
    const unsupported = config.preLaunchTask != null || config.postDebugTask != null || config.envFile != null || !!config.vmAdditionalArgs?.length;
    const flavor = launchFlavor(root, config.toolArgs);
    return { config, summary: { name, cwd, program, occurrence, revision, flutterMode, deviceId, unsupported, flavor } };
  });
}

function inside(root: string, path: string) {
  const part = relative(root, path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}
async function configurations(root: string) {
  try {
    const file = await realpath(join(root, '.vscode/launch.json'));
    if (!inside(root, file)) throw new RpcError('INVALID_LAUNCH_FILE');
    return parse(await readFile(file, 'utf8'), root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new RpcError('INVALID_LAUNCH_FILE', 2);
  }
}
export async function listConfigurations(root: string) {
  const rows = await configurations(root);
  return { hasLaunchFile: !!rows, items: rows?.map(row => row.summary) ?? [] };
}

export async function launchCommand(root: string, input: Input<'app.launch'>) {
  const rows = await configurations(root) ?? [];
  const matches = rows.filter(({ summary }) => [summary.name, summary.revision].includes(input.configuration));
  if (matches.length !== 1) throw new RpcError(matches.length ? 'AMBIGUOUS_CONFIGURATION' : 'CONFIGURATION_CHANGED', 2);
  return resolveCommand(root, matches[0], input);
}

/** Infer a test host only for workspaces where Flutter's default entry cannot work. */
export async function editorTestLaunch(root: string, deviceId: string) {
  if (await access(join(root, 'lib/main.dart')).then(() => true, () => false)) return;
  const rows = await configurations(root);
  const matches = rows?.filter(({ config }) => config.flutterMode === 'debug' &&
    (!config.deviceId || config.deviceId === deviceId) && basename(config.program) === 'main_fliwright.dart');
  if (!matches?.length) return;
  if (matches.length > 1) throw new RpcError('AMBIGUOUS_CONFIGURATION', 2);
  const { directory, target, flutterArgs, env } = await resolveCommand(root, matches[0], { deviceId });
  // Managed Flutter runs and native debug builds already select debug mode.
  return { directory, target, flutterArgs: flutterArgs.slice(1), env };
}

async function resolveCommand(root: string, row: ReturnType<typeof parse>[number],
    input: Pick<Input<'app.launch'>, 'deviceId' | 'destinationKey' | 'platform'>) {
  const { config, summary } = row;
  if (summary.unsupported) throw new RpcError('UNSUPPORTED_LAUNCH_OPTIONS', 2);
  if (config.deviceId && ![input.deviceId, input.destinationKey].includes(config.deviceId)) throw new RpcError('DEVICE_MISMATCH', 2);
  const mode = config.flutterMode;
  if (!['debug','profile','release'].includes(mode) || (input.platform === 'ios' && mode !== 'debug')) throw new RpcError('UNSUPPORTED_FLUTTER_MODE', 2);
  const expandArgument = (value: string) => expand(value, root);
  const directory = await realpath(resolve(root, expandArgument(config.cwd))).catch(() => { throw new RpcError('INVALID_LAUNCH_DIRECTORY', 2); });
  const target = expandArgument(config.program);
  let entry = resolve(directory, target);
  if (!inside(root, directory) || !inside(root, entry)) throw new RpcError('INVALID_LAUNCH_DIRECTORY', 2);
  // The entry point may be generated during the build. Check its nearest existing parent too.
  while (entry !== root) {
    const canonical = await realpath(entry).catch(() => undefined);
    if (canonical) {
      if (!inside(root, canonical)) throw new RpcError('INVALID_LAUNCH_DIRECTORY', 2);
      break;
    }
    entry = dirname(entry);
  }
  const toolArgs = (config.toolArgs ?? []).map(expandArgument);
  if (toolArgs.some(arg => /^-[dt]|^--(?:device-id|target|machine|no-machine|debug|release|profile)(?:=|$)|^--$/.test(arg))) {
    throw new RpcError('RESERVED_FLUTTER_ARGUMENT', 2);
  }
  const flutterArgs = ['--' + mode, ...toolArgs, ...(config.args ?? []).map(value => '--dart-entrypoint-args=' + expandArgument(value))];
  const env = Object.fromEntries(Object.entries(config.env ?? {}).map(([key, value]) => [key, expandArgument(value)]));
  return { summary, directory, target, flutterArgs, env };
}

export async function flutterTool(root: string, overrides: NodeJS.ProcessEnv) {
  const home = homedir();
  const paths = [join(root, '.fvm/flutter_sdk/bin'), ...(process.env.FLUTTER_ROOT ? [join(process.env.FLUTTER_ROOT, 'bin')] : []),
    ...(process.env.PATH ?? '').split(delimiter), join(home, 'fvm/default/bin'), join(home, 'flutter/bin'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(isAbsolute);
  for (const dir of paths) {
    const bin = join(dir, 'flutter');
    if (await access(bin, constants.X_OK).then(() => true, () => false)) {
      return { flutterBin: await realpath(bin), env: { ...process.env, PATH: paths.join(delimiter), ...overrides } };
    }
  }
  throw new RpcError('FLUTTER_NOT_FOUND');
}
