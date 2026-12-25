import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { CliError } from '../CommandRegistry.js';

export interface ExplorationTool {
  description: string;
  input: z.AnyZodObject;
  execute(args: unknown): Promise<{ data: unknown; images?: string[] }>;
}

const rpc = z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).optional(),
  method: z.string(), params: z.object({ protocolVersion: z.string().optional(), name: z.string().optional(), arguments: z.unknown() }).optional() });
const failure = (message: string) => ({ isError: true, content: [{ type: 'text', text: message }] });

// A stateless, loopback-only MCP endpoint scoped to a single Codex invocation.
// The worker session, project path and authority to grant actions stay in the parent.
export async function runDelegatedCodex(options: { agentCommand?: string; agentModel?: string; maxMs: number }, prompt: string,
  tools: Map<string, ExplorationTool>, signal: AbortSignal) {
  const directory = await mkdtemp(join(tmpdir(), 'fliwright-delegate-'));
  const token = randomUUID();
  let active: Promise<unknown> | undefined;
  async function call(name: string, args: unknown) {
    const tool = tools.get(name);
    if (!tool || !tool.input.safeParse(args).success) return failure('Invalid tool or arguments. Check the tool schema.');
    if (active) return failure('Wait for the previous tool result.');
    if (signal.aborted) return failure('Delegation ended.');
    try {
      const result = tool.execute(args);
      active = result;
      const { data, images = [] } = await result;
      return { content: [{ type: 'text', text: JSON.stringify(data) },
        ...images.map(data => ({ type: 'image', mimeType: 'image/png', data }))] };
    } catch (error) {
      return failure(error instanceof CliError && error.code === 'INVALID_INPUT' ? error.message : 'Exploration unavailable. Report the blocker.');
    } finally { active = undefined; }
  }
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}` || req.headers.origin || req.url !== '/mcp') return res.writeHead(403).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 65536) return res.writeHead(413).end();
      }
      const { id, method, params } = rpc.parse(JSON.parse(body));
      if (id === undefined) return res.writeHead(202).end();
      let result: unknown;
      if (method === 'initialize') result = { protocolVersion: params?.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'fliwright', version: '1' } };
      if (method === 'ping') result = {};
      if (method === 'tools/list') result = { tools: [...tools].map(([name, tool]) => ({ name, description: tool.description,
        inputSchema: zodToJsonSchema(tool.input, { $refStrategy: 'none' }) })) };
      if (method === 'tools/call') result = await call(params?.name ?? '', params?.arguments ?? {});
      const reply = result ? { result } : { error: { code: -32601, message: 'Method not found' } };
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
    } catch { res.writeHead(400).end(); }
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local tools unavailable.');
    const config = `mcp_servers={fliwright={url="http://127.0.0.1:${address.port}/mcp",bearer_token_env_var="FLIWRIGHT_TOOL_TOKEN",required=true,default_tools_approval_mode="approve",tool_timeout_sec=${Math.ceil(options.maxMs / 1000)}}}`;
    const args = ['exec', '--ephemeral', '--sandbox', 'read-only', '--skip-git-repo-check', '-c', config,
      '-c', 'features.shell_tool=false', '--output-last-message', 'report.txt'];
    if (options.agentModel) args.push('--model', options.agentModel);
    const { PATH, HOME, LANG, SystemRoot, USERPROFILE } = process.env;
    signal.throwIfAborted();
    const child = spawn(options.agentCommand ?? 'codex', [...args, '-'], { cwd: directory, stdio: ['pipe', 'ignore', 'ignore'],
      env: { PATH, HOME, LANG, SystemRoot, USERPROFILE, FLIWRIGHT_TOOL_TOKEN: token } });
    let kill: NodeJS.Timeout | undefined;
    const cancel = () => {
      child.kill('SIGTERM');
      kill = setTimeout(() => child.kill('SIGKILL'), 3000);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      child.stdin.on('error', () => child.kill());
      child.stdin.end(prompt);
      const [code] = await once(child, 'close');
      signal.throwIfAborted();
      if (code !== 0) throw new Error('Codex failed.');
      return (await readFile(join(directory, 'report.txt'), 'utf8')).trim().replaceAll(token, '[redacted]');
    } finally {
      clearTimeout(kill);
      signal.removeEventListener('abort', cancel);
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await active?.catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}
