import { randomInt, randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { AiParseError, AiTimeoutError, CliJsonAdapter } from '@fliwright/core';
import { z } from 'zod';
import { CliError, type CommandContext } from '../CommandRegistry.js';
import { agentFlags, explorationAgent } from './exploration-agent.js';

export const checkAgentInput = z.object({
  ...agentFlags, agent: agentFlags.agent.unwrap(), vision: z.boolean().default(false),
  modelTimeoutMs: z.number().int().positive().max(120000).default(30000),
});

const reply = z.object({ suggestions: z.tuple([z.object({
  ref: z.number().int().nonnegative(), kind: z.literal('prioritize'),
}).strict()]) }).strict();

function chunk(type: string, data: Buffer) {
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length);
  output.write(type, 4, 'ascii');
  data.copy(output, 8);
  output.writeUInt32BE(crc32(output.subarray(4, -4)), output.length - 4);
  return output;
}

// Two grayscale PNGs with a single changed tile. Only the pixels reveal which tile changed.
function grid(colors: number[]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(256, 0);
  header.writeUInt32BE(256, 4);
  header[8] = 8;
  const pixels = Buffer.alloc(256 * 257);
  for (const [index, color] of colors.entries()) {
    const left = (index % 2) * 128 + 8;
    const top = Math.floor(index / 2) * 128 + 8;
    for (let y = top; y < top + 112; y++) {
      const start = y * 257 + 1 + left; // Each scanline starts with filter byte 0.
      pixels.fill(color, start, start + 112);
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

export async function checkAgentCommand(input: z.infer<typeof checkAgentInput>, { signal }: CommandContext) {
  const adapter = new CliJsonAdapter(explorationAgent(input, true)!);
  const expected = randomInt(4);
  const catalog = ['top left', 'top right', 'bottom left', 'bottom right'].map((position, ref) => ({
    ref, position, kind: 'tap', eligible: input.vision || ref === expected,
  }));
  const task = input.vision ? 'Compare before.png and current.png. Select the one tile whose brightness changed.'
    : 'Select the only eligible action.';
  const request = {
    system: 'Use only the supplied data. Do not call tools. Return only JSON with exactly one suggestion of kind prioritize and its integer catalog ref.',
    prompt: JSON.stringify({ task, catalog, format: { suggestions: [{ kind: 'prioritize', ref: 'integer' }] } }),
    responseFormat: 'json' as const,
  };
  const before = catalog.map(() => randomInt(2) ? 224 : 64);
  const current = [...before];
  current[expected] = before[expected] === 64 ? 224 : 64;
  const started = Date.now();
  let output: unknown;
  try {
    const result = await adapter.invoke({ ...request, ...(input.vision && { images: [
      { name: 'before.png', mimeType: 'image/png', data: grid(before) },
      { name: 'current.png', mimeType: 'image/png', data: grid(current) },
    ] }) }, { isolated: true, runtime: {}, callId: randomUUID(), signal, timeoutMs: input.modelTimeoutMs });
    output = result.json;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AiTimeoutError) throw new CliError('AGENT_TIMEOUT', 'The selected Agent timed out.');
    if (error instanceof AiParseError) throw new CliError('AGENT_INVALID_RESPONSE', 'Expected a JSON reply from the selected Agent.');
    throw new CliError('AGENT_UNAVAILABLE', 'Could not run the selected Agent. Check its executable, model and sign-in.');
  }
  const parsed = reply.safeParse(output);
  if (!parsed.success) throw new CliError('AGENT_INVALID_RESPONSE', 'Expected a single prioritize suggestion with an integer ref.');
  const selected = parsed.data.suggestions[0].ref;
  const data = { agent: input.agent, requestedModel: input.agentModel, vision: input.vision, images: input.vision ? 2 : 0,
    selected, expected, elapsedMs: Date.now() - started };
  if (selected !== expected) throw new CliError('AGENT_WRONG_CHOICE', 'The selected action did not match the test case.', 3, data);
  return data;
}
