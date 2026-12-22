import { expect, it } from 'vitest';
import { LaunchLog } from '../src/launch-log.js';

it('keeps startup lines across heavy runtime output, with a monotonic cursor for gaps', () => {
  const log = new LaunchLog(400);
  log.append('Launch', 'Building\nRunning');
  log.pinStartup();
  for (let index = 0; index < 20; index++) log.append('App', String(index));
  const { items } = log.read();
  expect(items.map(line => line.text)).toEqual(['Building', 'Running', '16', '17', '18', '19']);
  expect(log.read(2).items[0].seq).toBe(19);
  expect(log.read(22)).toEqual({ items: [], more: false });
});

it('redacts command values, endpoints and credentials before paging the log', () => {
  const log = new LaunchLog();
  log.protect(['secret-value']);
  log.append('stderr', '\u001b[31mcompiler failure\u001b[0m\nws://localhost:4900/private/ws\nsecret-value\nAuthorization: Bearer private\n--dart-define=VALUE=private');
  for (let i = 0; i < 260; i++) log.append('App', 'line ' + i);
  const first = log.read();
  expect(first.items[0].text).toBe('compiler failure');
  expect(JSON.stringify(first)).not.toMatch(/secret-value|private|localhost/);
  expect(first.more).toBe(true);
  const next = log.read(first.items.at(-1)!.seq);
  expect(next.items.at(-1)?.text).toBe('line 259');
  expect(next.more).toBe(false);
});

it('keeps ANSI attributes as bounded UTF-16 spans on the redacted text', () => {
  const log = new LaunchLog();
  log.protect(['private']);
  log.append('App', '📱 \x1b[1;31mred\x1b[0m pri\x1b[32mvate\x1b[0m \x1b[38;5;196;48;2;1;2;3mOK\x1b[0m');
  log.append('App', '\x1b[38;2;12;34;56mhello\nworld\x1b[39m!');
  log.append('App', '\x1b[2Jnormal');
  log.append('App', 'Authori\x1b[31mzation: Bearer secret-value\x1b[0m');
  const { items } = log.read();
  expect(items[0].text).toBe('📱 red [redacted] OK');
  expect(items[0].styles).toMatchObject([
    { start: 3, length: 3, foreground: 0xcd0000, bold: true },
    { start: 18, length: 2, foreground: 0xff0000, background: 0x010203 },
  ]);
  for (const item of items.slice(1, 3)) expect(item.styles).toEqual([{ start: 0, length: 5, foreground: 0x0c2238 }]);
  expect(items[3]).not.toHaveProperty('styles');
  expect(items[3].text).toBe('normal');
  expect(items[4].text).toBe('[redacted]');
  expect(JSON.stringify(items)).not.toMatch(/secret-value|private|\\u001b/);
});

it('resets colors independently per stream and counts style data against page and history limits', () => {
  const log = new LaunchLog();
  log.append('stdout', '\x1b[94mblue');
  log.append('stderr', 'plain');
  log.append('stdout', 'blue\x1b[m plain');
  const { items } = log.read();
  expect(items[1].styles).toBeUndefined();
  expect(items[2].styles).toEqual(items[0].styles);
  expect(items[2].styles?.[0].length).toBe(4);
  for (let i = 0; i < 200; i++) log.append('App', '\x1b[32mX\x1b[0m '.repeat(300));
  const page = log.read();
  expect(page.items[0].seq).toBeGreaterThan(3);
  expect(page.more).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(250_000);
});

it('preserves colors around redactions and ignores non-color terminal commands', () => {
  const log = new LaunchLog();
  log.append('App', '\x1b[2K\x1b[34mopen https://example.test/private now\x1b[0m');
  const line = log.read().items[0];
  expect(line.text).toBe('open [url] now');
  expect(line.styles).toEqual([{ start: 0, length: 14, foreground: 0x0000ee }]);
});
