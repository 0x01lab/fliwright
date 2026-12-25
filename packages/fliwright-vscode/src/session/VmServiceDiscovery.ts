import { normalizeVmServiceUrl as normalizeCoreVmServiceUrl, type VmServiceEndpoint, type VmServiceEndpointSource } from '@fliwright/core';

const TRAILING_URL_PUNCTUATION = /[),.;\]}]+$/;

export function extractVmServiceUrls(text: string): string[] {
  const urls = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const matches = line.matchAll(/\b(?:https?|wss?):\/\/[^\s<>"'`]+/g);
    for (const match of matches) {
      const raw = cleanRawUrl(match[0]);
      const expanded = expandPossibleVmServiceUrls(raw);
      if (expanded.length === 1 && expanded[0] === raw && !isLikelyVmServiceLogLine(line)) {
        continue;
      }
      for (const value of expanded) {
        const normalized = normalizeVmServiceUrl(value);
        if (normalized) {
          urls.delete(normalized);
          urls.add(normalized);
        }
      }
    }
  }

  return [...urls];
}

/** Keeps fragmented DAP output while notifying only when its latest endpoint changes. */
export class VmServiceDebugOutput {
  private buffer = '';
  // The debugger announces its forwarded address only once. Keep it private to this debug session.
  #latestUrl: string | undefined;
  private forwarded = false;
  private launchedDeviceId: string | undefined;

  constructor(private readonly configuredDeviceId?: string) {}

  get target() {
    return this.#latestUrl ? { url: this.#latestUrl, deviceId: this.launchedDeviceId ?? this.configuredDeviceId } : undefined;
  }

  deviceIdForUrl(url: string): string | undefined {
    return normalizeVmServiceUrl(url) === this.#latestUrl ? this.target?.deviceId : undefined;
  }

  accept(message: unknown): string | undefined {
    if (typeof message !== 'object' || message === null) return undefined;
    const event = message as { type?: string; event?: string; body?: Record<string, unknown> };
    if (event.type !== 'event') return undefined;
    if (event.event === 'output' && typeof event.body?.output === 'string') {
      return this.append(event.body.output);
    }
    if (event.event === 'flutter.appStart' && typeof event.body?.deviceId === 'string') {
      this.launchedDeviceId = event.body.deviceId.trim() || undefined;
    }
    if (event.event === 'dart.debuggerUris') {
      // Dart-Code exposes the host-accessible address separately for forwarded devices.
      for (const value of [event.body?.clientVmServiceUri, event.body?.vmServiceUri, event.body?.observatoryUri]) {
        const url = typeof value === 'string' ? normalizeVmServiceUrl(value) : null;
        if (url) {
          this.forwarded = true;
          return this.announce(url);
        }
      }
    }
    return undefined;
  }

  append(text: string): string | undefined {
    if (this.forwarded) return undefined;
    this.buffer = `${this.buffer}${text}`.slice(-20000);
    const latestUrl = extractVmServiceUrls(this.buffer).at(-1);
    if (latestUrl) return this.announce(latestUrl);
    return undefined;
  }

  private announce(latestUrl: string): string | undefined {
    this.buffer = '';
    if (latestUrl === this.#latestUrl) return undefined;
    this.#latestUrl = latestUrl;
    return latestUrl;
  }

  clear(): void {
    this.buffer = '';
    this.#latestUrl = undefined;
    this.forwarded = false;
    this.launchedDeviceId = undefined;
  }
}

export function normalizeVmServiceUrl(value: string | null | undefined): string | null {
  return normalizeCoreVmServiceUrl(value);
}

/** Adapter used by Core resolver consumers while retaining DAP/log ownership in VS Code. */
export function vmServiceLogEndpointSource(logText: string): VmServiceEndpointSource {
  return {
    name: 'vscode-debug-output',
    async acquire() {
      return extractVmServiceUrls(logText).map((url): VmServiceEndpoint => ({
        url,
        kind: 'direct-vm',
        source: 'vscode-debug-output',
        scope: 'developer-workspace',
        acquiredAt: new Date().toISOString(),
      }));
    },
  };
}

function isLikelyVmServiceLogLine(line: string): boolean {
  return /\b(?:dart\s+)?vm service\b|\bdebug service\b|\bobservatory\b|\bdds\b/i.test(line);
}

function cleanRawUrl(value: string): string {
  return value.replace(TRAILING_URL_PUNCTUATION, '');
}

function expandPossibleVmServiceUrls(raw: string): string[] {
  try {
    const url = new URL(raw);
    const embedded = url.searchParams.get('uri') ?? url.searchParams.get('vmServiceUri');
    if (embedded) return [embedded];
  } catch {
    // Ignore unparsable log fragments.
  }

  return [raw];
}
