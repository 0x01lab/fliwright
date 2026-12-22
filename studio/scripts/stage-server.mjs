import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, sep } from 'node:path';

// Use pnpm's published files, but ship only the Server runtime graph. The CLI's
// peer tools and TDD's runners are resolved from the trusted project by Studio.
const source = realpathSync(process.argv[2]);
const target = process.argv[3];
const staged = new Map();

function stage(directory, destination) {
  const manifest = join(directory, 'package.json');
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  if (staged.has(pkg.name)) {
    assert.equal(staged.get(pkg.name), directory, `Conflicting Server dependencies for ${pkg.name}`);
    return;
  }
  staged.set(pkg.name, directory);
  cpSync(directory, destination, {
    recursive: true,
    filter(file) {
      if (basename(file) === 'node_modules' || /\.d\.[cm]?ts$|\.map$/.test(file)) return false;
      return !(pkg.name === 'zod' && relative(directory, file) === 'src');
    },
  });

  const require = createRequire(manifest);
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (pkg.name === '@fliwright/tdd' && (name === 'vitest' || name === '@fliwright/vitest')) continue;
    const modules = require.resolve.paths(name).find(path => existsSync(join(path, name, 'package.json')));
    assert.ok(modules, `Missing ${name} for ${pkg.name}`);
    const dependency = realpathSync(join(modules, name));
    assert.ok(dependency.startsWith(source + sep), `${name} resolved outside the deployment`);
    stage(dependency, join(target, 'node_modules', name));
  }
}

stage(source, target);
