import { z } from 'zod/v4';
import { webMcpPageTool, webMcpTools } from '../webmcp-contracts.js';

interface ModelContext {
  registerTool(tool: {
    name: string;
    description: string;
    inputSchema: object;
    annotations: { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: boolean };
    execute: (input: unknown, context?: { signal: AbortSignal }) => Promise<string>;
  }, options: { signal: AbortSignal }): void | Promise<void>;
}

export async function registerCloudTools(context: ModelContext, signal: AbortSignal, getPageContext: () => unknown) {
  const registrations = Object.entries(webMcpTools).map(async ([name, tool]) => {
    const confirmation = 'confirmation' in tool;
    await context.registerTool({
      name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.input, { target: 'draft-7' }),
      annotations: { readOnlyHint: !confirmation, consequentialHint: confirmation, untrustedContentHint: true },
      async execute(input, execution) {
        signal.throwIfAborted();
        const response = await fetch(`/api/webmcp/tools/${name}`, {
          method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input ?? {}), signal: execution?.signal,
        });
        if (response.type === 'opaqueredirect' || response.status === 401) {
          return JSON.stringify({ code: 'AUTH_REQUIRED', error: 'Sign in to Fliwright Cloud again' });
        }
        if (!response.headers.get('content-type')?.includes('application/json')) {
          return JSON.stringify({ code: 'REQUEST_FAILED', error: 'Cloud returned an unexpected tool response' });
        }
        return JSON.stringify(await response.json());
      },
    }, { signal });
  });
  registrations.push(Promise.resolve().then(async () => {
    if (signal.aborted) return;
    await context.registerTool({
      name: webMcpPageTool.name,
      description: webMcpPageTool.description,
      inputSchema: z.toJSONSchema(webMcpPageTool.input, { target: 'draft-7' }),
      annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
      async execute(input, execution) {
        signal.throwIfAborted();
        execution?.signal.throwIfAborted();
        if (!webMcpPageTool.input.safeParse(input ?? {}).success)
          return JSON.stringify({ code: 'INVALID_INPUT', error: 'This tool takes no arguments' });
        return JSON.stringify(getPageContext());
      },
    }, { signal });
  }));
  const results = await Promise.allSettled(registrations);
  if (!signal.aborted && results.some(result => result.status === 'rejected')) {
    console.warn('Some Fliwright Cloud WebMCP tools could not be registered.');
  }
}

export type { ModelContext };
