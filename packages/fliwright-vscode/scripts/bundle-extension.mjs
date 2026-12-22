import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.dirname(fileURLToPath(import.meta.resolve('@fliwright/cli')));
const { version } = JSON.parse(readFileSync(path.join(cli, '../package.json'), 'utf8'));
const cliRequire = createRequire(import.meta.resolve('@fliwright/cli'));
const jitiManifestPath = cliRequire.resolve('jiti/package.json');
const jitiManifest = JSON.parse(readFileSync(jitiManifestPath, 'utf8'));
// The lazy entry resolves Babel relative to import.meta.url after bundling.
// Its public static entry lets esbuild include that transform in the VSIX.
const jitiStatic = path.resolve(path.dirname(jitiManifestPath), jitiManifest.exports['./static'].import);

export function bundleExtension(options = {}) {
  return build({
    absWorkingDir: root,
    entryPoints: ['src/extension.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['vscode'],
    alias: { jiti: jitiStatic },
    // Bundling relocates import.meta.url away from the CLI's package.json.
    plugins: [{
      name: 'fliwright-cli-version',
      setup(build) {
        build.onLoad({ filter: /\/version\.js$/ }, ({ path: file }) => {
          if (file === path.join(cli, 'version.js')) return { contents: `export const cliVersion = ${JSON.stringify(version)};` };
        });
      },
    }],
    outfile: 'dist/extension.js',
    sourcemap: true,
    // Bundled CommonJS dependencies inspect
    // their module location during initialization, even in the ESM VSIX.
    banner: { js: 'import{createRequire as __fliwrightCreateRequire}from"module";import{fileURLToPath as __fliwrightFileURLToPath}from"node:url";import{dirname as __fliwrightDirname}from"node:path";const require=__fliwrightCreateRequire(import.meta.url);const __filename=__fliwrightFileURLToPath(import.meta.url);const __dirname=__fliwrightDirname(__filename);' },
    ...options,
  });
}

export async function bundleServer(server) {
  mkdirSync(server, { recursive: true });
  writeFileSync(path.join(server, 'package.json'), JSON.stringify({ type: 'module', version }));
  for (const [entry, output] of [['shared/server.js', 'server.js'], ['worker.js', 'worker.js']]) {
    await bundleExtension({ external: ['vitest/node'], entryPoints: [path.join(cli, 'session', entry)], outfile: path.join(server, 'dist/session', output), sourcemap: false });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await bundleExtension();
  await bundleServer(path.join(root, 'dist/local'));
}
