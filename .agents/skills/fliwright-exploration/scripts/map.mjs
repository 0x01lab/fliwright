import { attach, resourceGraph } from './resources.mjs';
// Local exploration notebook. This never executes recorded UI instructions.
import { readFile, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { report } from './report.mjs';
import { pageGraph } from './graph.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const read = async file => JSON.parse(await readFile(file, 'utf8'));
export function summary(map) {
  const reached = new Set(map.visits.map(v => v.location));
  const pending = map.pages.filter(p => !reached.has(p.location) && !p.blocked);
  return { revision: map.revision, scenario: map.scenario, last: map.visits.at(-1), visits: map.visits.length,
    candidates: map.pages.length, reached: map.pages.filter(p => reached.has(p.location)).length,
    discovered: [...reached].filter(location => !map.pages.some(p => p.location === location)),
    pending: pending.map(p => p.location), blocked: map.pages.filter(p => p.blocked && !reached.has(p.location))
      .map(p => [p.location, p.blocked]), followUp: map.visits.filter(v => v.issue).map(v => [v.id, v.issue]) };
}

export async function notebook(directory, command, input = {}) {
  const file = join(directory, 'map.json');
  if (command === 'status') return summary(await read(file));
  if (command === 'graph') {
    const map = await read(file);
    if (input.location !== undefined && input.resource !== undefined) throw Error('Choose location or resource');
    const all = pageGraph(map);
    const focus = input.location === undefined ? input.resource : 'page:' + input.location;
    const resources = resourceGraph(map, all, focus, input.depth);
    if (input.resource !== undefined) return { revision: map.revision, scenario: map.scenario, resources };
    return { ...(input.location === undefined ? all : pageGraph(map, input.location)), resources };
  }
  if (command === 'path') {
    const { visits } = await read(file);
    const end = visits.findIndex(v => v.id === input.id);
    if (end < 0) throw Error('Unknown visit');
    const start = visits.slice(0, end + 1).findLastIndex(v => v.start);
    return visits.slice(start, end + 1);
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = file + '.lock';
  await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    if (command === 'init') {
      const { ok, data } = await read(input.plan);
      if (!ok || !text(data?.revision) || !data.scenarios?.some(s => s.name === input.scenario) || !Array.isArray(data.pages)) throw Error('Invalid plan or scenario');
      const pages = data.pages.map(({ id, location, registrations }) => ({ id, location, registrations }));
      const map = { version: 1, revision: data.revision, scenario: input.scenario, pages, links: [], visits: [], resources: [], relations: [] };
      await writeFile(file, JSON.stringify(map, null, 2), { mode: 0o600, flag: 'wx' });
      return summary(map);
    }
    const map = await read(file);
    if (command === 'report') return await report(directory, map, summary(map));
    if (input.revision !== map.revision || input.scenario !== map.scenario) throw Error('Revision or scenario changed');
    let attached;
    if (command === 'resource') {
      attached = attach(map, pageGraph(map), input);
    } else if (command === 'link') {
      const { kind, from, to, action } = input;
      if (!['navigation', 'requires'].includes(kind) || ![from, to, action].every(text)) {
        throw Error('Specify relation kind, source, destination and action or prerequisite');
      }
      const known = new Set(pageGraph(map).nodes.map(n => n.id));
      for (const endpoint of [from, to]) {
        if (!known.has(endpoint) && !/^view:\S/.test(endpoint)) throw Error('Unknown location: ' + endpoint);
      }
      map.links ??= [];
      if (!map.links.some(e => e.kind === kind && e.from === from && e.to === to && e.action === action)) {
        map.links.push({ kind, from, to, action });
      }
    } else if (command === 'block') {
      if (!Array.isArray(input.locations) || !text(input.reason)) throw Error('Specify locations and reason');
      for (const location of input.locations) {
        const page = map.pages.find(p => p.location === location);
        if (!page || map.visits.some(v => v.location === location)) throw Error(`Unknown or already observed: ${location}`);
        page.blocked = input.reason;
      }
    } else if (command === 'visit') {
      const { id, from, location, title, action, issue, start } = input;
      if (![id, location, title, action].every(text) || map.visits.some(v => v.id === id)) throw Error('Missing fields or duplicate visit');
      if (start === true ? from !== undefined : !text(from) || map.visits.at(-1)?.id !== from) throw Error('Check previous visit or declare a new start');
      const { transition } = input;
      if (transition !== undefined && (start || !['navigate', 'observe', 'reset'].includes(transition))) {
        throw Error('Use navigate, observe or reset on a non-start visit');
      }
      const png = await readFile(input.image);
      if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Expected PNG');
      const image = createHash('sha256').update(png).digest('hex') + '.png';
      await writeFile(join(directory, image), png, { flag: 'wx', mode: 0o600 }).catch(async error => {
        if (error.code !== 'EEXIST' || !(await readFile(join(directory, image))).equals(png)) throw error;
      });
      const page = map.pages.find(p => p.location === location);
      if (page) delete page.blocked;
      map.visits.push({ id, from, start: start === true, location, title, action, image, issue, transition });
    } else throw Error('Use init, status, visit, link, graph, resource, block, path or report');
    const tmp = file + '.' + randomUUID();
    await writeFile(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
    await rename(tmp, file);
    if (attached) return attached;
    if (command === 'link') return { links: map.links.length };
    return { count: map.visits.length, last: map.visits.at(-1)?.id };
  } finally { await unlink(lock); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, directory, json] = process.argv;
  console.log(JSON.stringify(await notebook(directory, command, json ? JSON.parse(json) : {}), null, 2));
}
