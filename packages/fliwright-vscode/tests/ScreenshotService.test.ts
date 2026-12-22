import { describe, expect, it, vi } from 'vitest';
const target = { cwd: '/project', entry: 'server.js', sessionId: 'fixture' };
import { workspace } from 'vscode';
import { __webviewPanels } from 'vscode';
import { ScreenshotPreviewPanel, ScreenshotService } from '../src/screenshot/ScreenshotService.js';

describe('ScreenshotService', () => {
  it('explains a stalled Flutter frame when the server reports a capture deadline', async () => {
    const screenshot = vi.fn().mockRejectedValue(Object.assign(new Error('DEADLINE_EXCEEDED'), { code: 'DEADLINE_EXCEEDED' }));
    await expect(new ScreenshotService(screenshot).capture(target)).rejects.toThrow(/Flutter.*frame.*simulator/i);
    expect(screenshot).toHaveBeenCalledTimes(1);
  });

  it('captures and previews a long PNG at 3x resolution with vertical scrolling', async () => {
    const screenshot = vi.fn(async () => Buffer.from('long-png'));
    const service = new ScreenshotService(screenshot);
    const preview = await service.capture(target, { fullPage: true });
    expect(screenshot).toHaveBeenCalledWith(target, { pixelRatio: 3, fullPage: true });
    expect(preview).toMatchObject({ fullPage: true, dataUri: `data:image/png;base64,${Buffer.from('long-png').toString('base64')}` });
    const panel = new ScreenshotPreviewPanel();
    panel.show(preview);
    const webview = __webviewPanels.at(-1)?.webview;
    expect(webview?.html).toContain('max-height: none');
    expect(webview?.html).toContain('align-items: flex-start');
    expect(webview?.postedMessages.at(-1)).toMatchObject({ type: 'screenshot', base64: Buffer.from('long-png').toString('base64') });
    panel.show({ dataUri: 'data:image/png;base64,cG5n', mimeType: 'image/png' });
    expect(webview?.html).toContain('max-height: 100vh');
    panel.dispose();
  });

  it('propagates unsupported long capture errors without falling back to a viewport', async () => {
    const screenshot = vi.fn().mockRejectedValue(new Error('Multiple scroll views: specify scrollable'));
    await expect(new ScreenshotService(screenshot).capture(target, { fullPage: true }))
      .rejects.toThrow('Multiple scroll views');
    expect(screenshot).toHaveBeenCalledTimes(1);
  });

  it('captures the connected app at 3x resolution as a lossless in-memory png preview', async () => {
    const bytes = Buffer.from('png-bytes');
    const screenshot = vi.fn(async () => bytes);
    const createDirectory = vi.spyOn(workspace.fs, 'createDirectory');
    const writeFile = vi.spyOn(workspace.fs, 'writeFile');
    const service = new ScreenshotService(screenshot);

    const preview = await service.capture(target);

    expect(screenshot).toHaveBeenCalledWith(target, { pixelRatio: 3 });
    expect(preview).toEqual({
      dataUri: 'data:image/png;base64,cG5nLWJ5dGVz',
      mimeType: 'image/png',
    });
    expect(createDirectory).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('sends screenshot bytes to the preview webview instead of embedding them in html', async () => {
    __webviewPanels.length = 0;
    const panel = new ScreenshotPreviewPanel();
    const preview = {
      dataUri: 'data:image/png;base64,cG5nLWJ5dGVz',
      mimeType: 'image/png' as const,
    };

    panel.show(preview);

    const webview = __webviewPanels.at(-1)?.webview;
    expect(webview?.html).not.toContain(preview.dataUri);
    expect(webview?.postedMessages).toEqual([
      {
        type: 'screenshot',
        base64: 'cG5nLWJ5dGVz',
        mimeType: 'image/png',
      },
    ]);
  });
});
