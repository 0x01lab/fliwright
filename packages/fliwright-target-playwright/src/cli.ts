#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setupWalletProfile } from './WalletProfile.js';

const help = `Usage: fliwright-playwright setup-wallet [url] [options]

Set up a dedicated Chrome wallet profile for the test project.
Omit the DApp URL to reuse the saved URL or enter one when prompted.

  --cwd <directory>            Select the test project.
  --extension-id <id>          Open the specified Chrome Web Store listing.
  --chrome-executable <file>   Use this Chrome executable.
  -h, --help                   Show usage.`;

/** Run the Playwright adapter's local setup command. */
export async function runPlaywrightCli(
  argv: string[], stdin: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
): Promise<number> {
  const [command, ...args] = argv;
  if (command === undefined || command === '--help' || command === '-h') {
    console.log(help);
    return 0;
  }
  if (command !== 'setup-wallet') {
    console.error('Unknown command. Run fliwright-playwright --help.');
    return 2;
  }
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: {
      help: { type: 'boolean', short: 'h' },
      cwd: { type: 'string' },
      'extension-id': { type: 'string' },
      'chrome-executable': { type: 'string' },
    } });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (parsed.values.help) {
    console.log(help);
    return 0;
  }
  if (parsed.positionals.length > 1) {
    console.error('Provide one DApp URL.');
    return 2;
  }
  if (!stdin.isTTY) {
    console.error('Wallet setup needs an interactive terminal and a desktop running Chrome.');
    return 3;
  }

  const terminal = createInterface({ input: stdin, output: process.stderr, terminal: true });
  const controller = new AbortController();
  const cancel = () => controller.abort(new DOMException('Wallet setup cancelled.', 'AbortError'));
  terminal.once('SIGINT', cancel);
  terminal.once('close', cancel);
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    await setupWalletProfile({
      cwd: parsed.values.cwd,
      url: parsed.positionals[0],
      extensionId: parsed.values['extension-id'],
      chromeExecutable: parsed.values['chrome-executable'],
      signal: controller.signal,
      log: console.error,
      prompt: (message, signal) => terminal.question(message, { signal }),
    });
    return 0;
  } catch (error) {
    const failure = controller.signal.aborted ? controller.signal.reason : error;
    console.error(failure instanceof Error ? failure.message : String(failure));
    return controller.signal.aborted ? 130 : 3;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    terminal.off('close', cancel);
    terminal.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = await runPlaywrightCli(process.argv.slice(2));
}
