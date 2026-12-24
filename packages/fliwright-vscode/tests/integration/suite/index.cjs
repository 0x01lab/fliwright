const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

async function run() {
  const extension = vscode.extensions.getExtension('fliwright.fliwright-vscode')
    ?? vscode.extensions.all.find((item) => item.packageJSON?.displayName === 'Fliwright');
  assert.ok(extension, 'Fliwright extension should be discoverable');
  if (process.env.FLIWRIGHT_TEST_VSIX_ROOT) {
    const installedPath = path.relative(process.env.FLIWRIGHT_TEST_VSIX_ROOT, extension.extensionPath);
    assert.ok(installedPath && !installedPath.startsWith('..') && !path.isAbsolute(installedPath),
      `Extension should load from the installed VSIX, got ${extension.extensionPath}`);
    assert.equal(extension.packageJSON.version, process.env.FLIWRIGHT_TEST_VSIX_VERSION);
    for (const obsolete of ['dist/local', 'dist/catalog-worker.mjs', 'dist/testing/catalog-worker.js', 'dist/runner/VitestRunner.js']) {
      assert.ok(!fs.existsSync(path.join(extension.extensionPath,obsolete)), 'Obsolete execution entry in VSIX: '+obsolete);
    }
    for (const resource of [
      'dist/extension.js',
      'dist/webview/recordingCanvas.js',
      'dist/webview/recordingCanvas.css',
      'dist/webview/tailwind.css',
      'dist/webview/viewerApp.js',
      'dist/support/app.js',
      'media/fliwright-activitybar.svg',
      'media/fliwright-marketplace.png',
    ]) {
      assert.ok(fs.existsSync(path.join(extension.extensionPath, resource)), `${resource} should be inside the installed VSIX`);
    }
  }
  await extension.activate();
  const descriptor = path.join(process.env.FLIWRIGHT_SERVER_DIR, 'instance.json');
  for (let i = 0; i < 100 && !fs.existsSync(descriptor); i++) await new Promise(resolve => setTimeout(resolve,100));
  assert.ok(fs.existsSync(descriptor), 'Activation should start the external Server without a project operation');
  if (process.env.FLIWRIGHT_TEST_PROFILE) return require('./live.cjs').run(extension);

  // Exercise the packaged collector using the real extension host's executable.
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-editor-collection-'));
  try {
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.symlinkSync(path.dirname(require.resolve('vitest/package.json')), path.join(root, 'node_modules/vitest'), 'dir');
    fs.writeFileSync(path.join(root, 'editor.test.ts'), `
      import { test, beforeAll } from 'vitest';
      beforeAll(() => { throw new Error('collection must not run hooks'); });
      test.for(['home', 'assets'])('refresh %s', () => { throw new Error('collection must not run tests'); });
    `);
    const result = await extension.exports.collectTests(root, 'editor.test.ts');
    assert.deepEqual(result, { nodes: [
      { kind: 'test', title: 'refresh home' }, { kind: 'test', title: 'refresh assets' },
    ] });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }


  const commands = await vscode.commands.getCommands(true);
  for (const command of [
    'fliwright.setupServer',
    'fliwright.checkServerVersion',
    'fliwright.connect',
    'fliwright.runCurrentTest',
    'fliwright.openTestSource',
    'fliwright.runWorkspaceTests',
    'fliwright.openFailure',
    'fliwright.startRecording',
    'fliwright.stopRecording',
    'fliwright.insertRecordedTest',
    'fliwright.refreshStateProviders',
    'fliwright.takeScreenshot',
    'fliwright.takeLongScreenshot',
    'fliwright.searchMockApis',
    'fliwright.clearMockApiSearch',
    'fliwright.toggleActiveMockRules',
  ]) {
    assert.ok(commands.includes(command), `${command} should be registered`);
  }
  await vscode.commands.executeCommand('fliwright.checkServerVersion');
  await vscode.commands.executeCommand('fliwright.toggleActiveMockRules');
  await vscode.commands.executeCommand('fliwright.toggleActiveMockRules');
  await vscode.commands.executeCommand('fliwright.supportSettings.focus');

  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-open-test-source-'));
  try {
    for (const kind of ['testFile', 'testCase']) {
      const sourcePath = path.join(sourceRoot, `${kind}.test.ts`);
      fs.writeFileSync(sourcePath, '// Test source navigation fixture.\n');
      const uri = vscode.Uri.file(sourcePath);
      const node = kind === 'testFile' ? { kind, uri } : { kind, fileUri: uri };
      await vscode.commands.executeCommand('fliwright.openTestSource', node);
      assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, sourcePath,
        `${kind} should open its source file`);
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
    await vscode.commands.executeCommand('fliwright.openTestSource');
  } finally { fs.rmSync(sourceRoot, { recursive: true, force: true }); }
}

module.exports = { run };
