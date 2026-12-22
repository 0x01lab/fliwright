import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // Keep CLI manifest reads in Node, outside the webview's asset URL transform.
    server: { deps: { external: [/fliwright-cli\/dist\//] } },
    alias: {
      vscode: fileURLToPath(new URL('./tests/stubs/vscode.ts', import.meta.url)),
    },
  },
});
