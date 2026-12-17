import { isAbsolute } from 'node:path';
import { createHost } from './index.js';

const [option, socketPath, ...extra] = process.argv.slice(2);
if (option !== '--socket' || !socketPath || !isAbsolute(socketPath) || extra.length ||
    (process.platform === 'darwin' && Buffer.byteLength(socketPath) > 103)) {
  console.error('Usage: node dist/main.js --socket <absolute Unix socket path>');
  process.exitCode = 2;
} else {
  process.umask(0o077);
  const host = createHost();
  // The Swift window owns this process. Let socket cleanup cancel its local runs and release leases.
  process.once('SIGTERM', () => {
    host.close();
    setTimeout(() => process.exit(0), 6000).unref();
  });
  host.on('error', (error: NodeJS.ErrnoException) => {
    console.error(`Studio Host could not listen (${error.code ?? 'unknown'})`);
    process.exitCode = 1;
  });
  host.listen(socketPath, () => console.log('Studio Host ready'));
}
