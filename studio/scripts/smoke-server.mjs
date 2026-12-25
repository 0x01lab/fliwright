import assert from 'node:assert/strict';
import { join } from 'node:path';
import { lstat, readdir } from 'node:fs/promises';
const contents = join(process.argv[2], 'Contents');
for (const path of ['Helpers/node', 'Resources/Node-LICENSE', 'Resources/server']) {
  await assert.rejects(lstat(join(contents, path)), { code: 'ENOENT' }, `Studio must not bundle ${path}`);
}
// Measure unpacked bytes, including the executable, resources and code signature.
let bytes = 0;
for (const entry of await readdir(contents, { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) bytes += (await lstat(join(entry.parentPath, entry.name))).size;
}
console.log(`Studio bundle: ${(bytes / 1e6).toFixed(1)} MB`);
assert.ok(bytes < 50_000_000, 'Studio.app must stay below 50 MB unpacked');
assert.ok((await lstat(join(contents, 'Resources/InstallServer.mjs'))).isFile());
