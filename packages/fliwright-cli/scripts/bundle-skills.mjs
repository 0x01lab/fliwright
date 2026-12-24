import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { serverRevision, protocolVersion } from '@fliwright/protocol';
import { cliVersion } from '../dist/version.js';
import { reportSheetStyles } from '../dist/ReportSheetStyles.js';

await writeFile(new URL('../dist/server-version.json', import.meta.url), JSON.stringify({
  version: cliVersion, revision: serverRevision, protocol: protocolVersion,
}));
await writeFile(new URL('../dist/report-sheet.css', import.meta.url), reportSheetStyles);
await cp(new URL('../src/session/shared/notebook/', import.meta.url), new URL('../dist/session/shared/notebook/', import.meta.url), { recursive: true });
const source = new URL('../../../.agents/skills/', import.meta.url);
const target = new URL('../dist/skills/', import.meta.url);
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
for (const name of ['fliwright-tdd', 'fliwright-cli-workflows', 'fliwright-exploration', 'fliwright-agent-memory', 'write-fliwright-tests', 'write-fliwright-mock-rules']) {
  await cp(fileURLToPath(new URL(`${name}/`, source)), fileURLToPath(new URL(`${name}/`, target)), { recursive: true });
}
console.log('Bundled project automation Skills with the CLI.');
