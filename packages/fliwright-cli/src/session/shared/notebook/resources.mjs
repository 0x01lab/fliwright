import { createHash } from 'node:crypto';

const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Identifiers do not depend on visit order or how often a transition was taken.
export function edgeId({ kind, from, to, action }) {
  return 'edge:' + digest([kind, from, to, action]);
}

// Derive the built-in nodes from existing records. Only explicit references and
// their additional relationships need to be stored in map.json.
export function resourceGraph(map, pages, focus, depth = 2) {
  const nodes = new Map();
  const links = new Map();
  const adjacent = new Map();
  function add(id, kind, ref, title) {
    if (!nodes.has(id)) nodes.set(id, { id, kind, ref, title });
  }
  function connect(from, relation, to) {
    if (!nodes.has(from) || !nodes.has(to)) throw Error('Unknown resource endpoint: ' + from + ' -> ' + to);
    links.set(JSON.stringify([from, relation, to]), { from, relation, to });
    for (const [a, b] of [[from, to], [to, from]]) {
      if (!adjacent.has(a)) adjacent.set(a, new Set());
      adjacent.get(a).add(b);
    }
  }
  for (const page of pages.nodes) add('page:' + page.id, 'page', page.id, page.id);
  for (const page of map.pages) {
    for (const entry of page.registrations ?? []) {
      if (!entry.path) continue;
      const ref = entry.path + (entry.line ? ':' + entry.line : '') + (entry.column ? ':' + entry.column : '');
      const id = 'source:' + digest([ref, entry.symbol]);
      add(id, 'source', ref, entry.symbol || ref);
      connect('page:' + page.location, 'registeredAt', id);
    }
  }
  for (const visit of map.visits) {
    const id = 'visit:' + visit.id;
    const shot = 'image:' + visit.image;
    add(id, 'visit', visit.id, visit.title);
    if (visit.capture) nodes.get(id).capture = visit.capture;
    add(shot, 'screenshot', visit.image, '截图 ' + visit.image.slice(0, 10));
    connect(id, 'observed', 'page:' + visit.location);
    connect(id, 'captured', shot);
  }
  for (const edge of pages.edges) {
    add(edge.id, 'transition', edge.kind, edge.action);
    connect(edge.id, 'from', 'page:' + edge.from);
    connect(edge.id, 'to', 'page:' + edge.to);
    for (const pair of edge.evidence) {
      connect(edge.id, 'before', 'visit:' + pair.from);
      connect(edge.id, 'after', 'visit:' + pair.to);
    }
  }
  for (const item of map.resources ?? []) add(item.id, item.kind, item.ref, item.title);
  for (const item of map.relations ?? []) connect(item.from, item.relation, item.to);
  if (focus === undefined) return { nodes: [...nodes.values()], links: [...links.values()] };
  if (!nodes.has(focus)) throw Error('Unknown resource: ' + focus);
  if (!Number.isSafeInteger(depth) || depth < 0) throw Error('Expected a non-negative depth');
  const seen = new Set([focus]);
  let frontier = [focus];
  for (let i = 0; i < depth && frontier.length; i++) {
    const next = [];
    for (const id of frontier) {
      for (const neighbor of adjacent.get(id) ?? []) {
        if (seen.has(neighbor)) continue;
        seen.add(neighbor);
        next.push(neighbor);
      }
    }
    frontier = next;
  }
  return { nodes: [...seen].map(id => nodes.get(id)),
    links: [...links.values()].filter(link => seen.has(link.from) && seen.has(link.to)) };
}

export function attach(map, pages, input) {
  const { id, kind, ref, title = id, relation, target } = input;
  if (![id, kind, ref, title, relation].every(v => typeof v === 'string' && v.trim()) ||
      !Array.isArray(target) || !target.length) throw Error('Specify resource identity, relation and targets');
  const from = 'resource:' + id;
  const known = new Set(resourceGraph(map, pages).nodes.map(n => n.id));
  for (const to of target) {
    if (!known.has(to)) throw Error('Unknown resource target: ' + to);
  }
  map.resources ??= [];
  map.relations ??= [];
  const existing = map.resources.find(r => r.id === from);
  if (existing && (existing.kind !== kind || existing.ref !== ref || (input.title && existing.title !== title))) {
    throw Error('Resource id already refers to a different resource: ' + id);
  }
  if (!existing) map.resources.push({ id: from, kind, ref, title });
  for (const to of new Set(target)) {
    if (!map.relations.some(r => r.from === from && r.to === to && r.relation === relation)) {
      map.relations.push({ from, relation, to });
    }
  }
  return { id: from, relations: map.relations.filter(r => r.from === from).length };
}
