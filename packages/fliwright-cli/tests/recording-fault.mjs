import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
const { rename } = fs;
const fault = process.env.RECORDING_FAULT;
fs.rename = async (from, to) => {
  if (fault === 'disk-full' && basename(to) === 'capture.json') throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  await rename(from, to);
  if (basename(to) === fault || (fault === 'receipt' && to.endsWith('.control.json') &&
    JSON.parse(await fs.readFile(to, 'utf8')).receipts.some(([id, receipt]) => id === 'finish' && receipt.result))) process.kill(process.pid, 'SIGKILL');
};
syncBuiltinESMExports();
