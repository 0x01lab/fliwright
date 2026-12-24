import * as vscode from 'vscode';
import { compareBuilds, connectServer, formatBuild, installServer, installedBuild, isDevelopmentServer,
  latestServerVersion, serverEntry, type ServerBuild } from '@fliwright/client';
import { serverBuild } from '@fliwright/cli/run';

export async function ensureServer(start: () => Promise<void>, install: () => Promise<boolean>) {
  try { await start(); }
  catch (error) {
    if ((error as { code?: string }).code !== 'SERVER_NOT_INSTALLED') throw error;
    if (!await install()) return false;
    await start();
  }
  return true;
}

type Update = { action: 'upgrade' | 'retry' | 'rebuild' | 'client'; message: string };

export function serverUpdate(required: ServerBuild, running: ServerBuild, installed: ServerBuild | undefined,
  development: boolean, latest?: string): Update | undefined {
  const current = 'Running Fliwright Server ' + formatBuild(running) + '. ';
  const older = compareBuilds(running, required) < 0;
  const oldInstall = installed && compareBuilds(installed, required) < 0;
  if (installed && installed.protocol !== required.protocol) {
    return { action: 'client', message: current + 'The installed Server uses a different protocol. Update the extension and Server together.' };
  }
  if (installed && running.revision > installed.revision && compareBuilds(installed, running) > 0) {
    return { action: 'client', message: current + 'The running revision is newer. Use a matching client and Server build before switching.' };
  }
  if (development && (oldInstall || (older && !installed))) {
    return { action: 'rebuild', message: current + 'Rebuild the checkout with pnpm --filter @fliwright/cli... build and reconnect.' };
  }
  if (oldInstall || (older && !installed)) {
    const local = installed && compareBuilds(installed, running) !== 0 ? 'Installed ' + formatBuild(installed) + '. ' : '';
    return { action: 'upgrade', message: current + local + 'Upgrade to ' + formatBuild(required) + ' or later for all features.' };
  }
  if (installed && compareBuilds(installed, running) > 0) {
    return { action: 'retry', message: current + formatBuild(installed) +
      ' is installed. Finish active tasks and release retained sessions, then check again to switch.' };
  }
  if (!development && latest && compareBuilds({ ...required, version: latest, revision: 0 }, running) > 0) {
    return { action: 'upgrade', message: current + 'Version ' + latest + ' is available on npm.' };
  }
}

async function install(update?: Update) {
  if (isDevelopmentServer()) throw new Error('Build the development server with pnpm --filter @fliwright/cli... build.');
  const verb = update ? 'Upgrade' : 'Install';
  const folder = verb + ' from Folder…';
  const npm = verb + ' from npm';
  const choice = await vscode.window.showInformationMessage(update?.message ??
    'Fliwright Server is missing. Install ' + formatBuild(serverBuild) + ' or later in ~/.fliwright/runtime for VS Code and Studio.',
    folder, npm, 'Not Now');
  let source: string | undefined;
  if (choice === folder) {
    const selection = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true,
      canSelectMany: false, title: 'Select an extracted FliwrightServer folder from a trusted release', openLabel: verb + ' and Start' });
    source = selection?.[0]?.fsPath;
    if (!source) return false;
  } else if (choice !== npm) return false;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Installing Fliwright Server…' },
    () => installServer(source, undefined, serverBuild));
  return true;
}

export async function setupServer(output: vscode.OutputChannel, manual: boolean) {
  let running: ServerBuild | undefined;
  let registryUnavailable = false;
  const check = async () => {
    const entry = serverEntry();
    const { client, hello } = (await connectServer(entry))!;
    client.close();
    running = { version: hello.serverVersion, revision: hello.serverRevision ?? 0, protocol: hello.protocolVersion };
    output.appendLine('Running Fliwright Server ' + formatBuild(running));
    const installed = await installedBuild(entry);
    const development = isDevelopmentServer();
    const local = serverUpdate(serverBuild, running, installed, development);
    if (local || !manual || development) return local;
    const latest = await latestServerVersion().catch(() => undefined);
    registryUnavailable = !latest;
    return serverUpdate(serverBuild, running, installed, development, latest);
  };
  try {
    let update: Update | undefined;
    if (!await ensureServer(async () => { update = await check(); }, () => install())) return false;
    let changed = false;
    if (update?.action === 'upgrade') {
      if (!await install(update)) return true;
      changed = true;
      update = await check();
    }
    if (update) {
      const result = await vscode.window.showWarningMessage(update.message, 'Check Again', 'Later');
      if (result !== 'Check Again') return true;
      update = await check();
      if (update) {
        void vscode.window.showWarningMessage(update.message + ' Run “Fliwright: Check Server Version” to retry.');
        return true;
      }
    }
    if ((manual || changed) && running) void vscode.window.showInformationMessage('Fliwright Server ' + formatBuild(running) + ' is running.' +
      (registryUnavailable ? ' Could not check npm for newer releases.' : ''));
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    output.appendLine(message);
    const reason = message.includes('npm install') ? 'npm installation failed. Choose an extracted FliwrightServer folder instead.'
      : message === 'PROTOCOL_MISMATCH' ? 'Incompatible protocol. Update the extension and Server, then restart the Server after sessions finish.'
      : message.split('\n')[0];
    void vscode.window.showErrorMessage('Fliwright Server setup failed. ' + reason + ' Run “Fliwright: Set Up Fliwright Server” to retry.');
    return !!running;
  }
}
