import type { ParityOpenDiagnostics, ParityRequestDiagnostic } from '@fliwright/core';
import type { Page, Request, Response } from 'playwright-core';

type NavigationDetails = Pick<ParityOpenDiagnostics, 'documentStatus' | 'requests'>;
type PendingRequest = Pick<ParityRequestDiagnostic, 'url' | 'resourceType' | 'httpStatus'> & { startedAt: number };

const REQUEST_LIMIT = 8;

export function watchNavigation(page: Page): { read(finishedAt?: number): NavigationDetails; dispose(): void } {
  const pending = new Map<Request, PendingRequest>();
  const problems: ParityRequestDiagnostic[] = [];
  let documentStatus: number | undefined;

  function onRequest(request: Request): void {
    const url = new URL(request.url());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    pending.set(request, {
      url: (url.origin + url.pathname).slice(0, 500), resourceType: request.resourceType(), startedAt: Date.now(),
    });
  }

  function onResponse(response: Response): void {
    const request = response.request();
    const entry = pending.get(request);
    if (!entry) return;
    entry.httpStatus = response.status();
    if (request.isNavigationRequest() && !request.serviceWorker() && request.frame() === page.mainFrame()) {
      documentStatus = entry.httpStatus;
    }
  }

  function describe(entry: PendingRequest, status: ParityRequestDiagnostic['status'], finishedAt = Date.now()): ParityRequestDiagnostic {
    const { startedAt, ...request } = entry;
    return { ...request, status, elapsedMs: finishedAt - startedAt };
  }

  function take(request: Request): PendingRequest | undefined {
    const entry = pending.get(request);
    pending.delete(request);
    return entry;
  }

  function remember(problem: ParityRequestDiagnostic): void {
    problems.push(problem);
    if (problems.length > REQUEST_LIMIT) problems.shift();
  }

  function onFinished(request: Request): void {
    const entry = take(request);
    if (entry?.httpStatus !== undefined && entry.httpStatus >= 400) remember(describe(entry, 'http-error'));
  }

  function onFailed(request: Request): void {
    const entry = take(request);
    if (!entry) return;
    if (entry.httpStatus !== undefined && entry.httpStatus >= 400) {
      remember(describe(entry, 'http-error'));
    } else {
      remember({ ...describe(entry, 'failed'), error: request.failure()?.errorText.slice(0, 120) });
    }
  }

  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfinished', onFinished);
  page.on('requestfailed', onFailed);
  return {
    read: (finishedAt = Date.now()) => ({
      documentStatus,
      requests: [...Array.from(pending.values()).slice(0, REQUEST_LIMIT).map(entry => describe(entry, 'pending', finishedAt)), ...problems],
    }),
    dispose() {
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfinished', onFinished);
      page.off('requestfailed', onFailed);
    },
  };
}
