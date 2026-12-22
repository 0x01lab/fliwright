import { assignNavigation } from './navigation.mjs';
import { edgeId } from './resources.mjs';

// Pages, declared relations and observations are the only stored facts. Build
// indexes on read so a later visit never leaves stale adjacency or evidence.
export function pageGraph(map, location) {
  const nodes = new Map();
  const edges = new Map();
  const seen = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, { id, pageIds: [], visits: [] });
    return nodes.get(id);
  }
  function connect(kind, from, to, action, evidence) {
    const key = JSON.stringify([kind, from, to, action]);
    if (!edges.has(key)) edges.set(key, { kind, from, to, action, declared: false, evidence: [] });
    const edge = edges.get(key);
    if (evidence) edge.evidence.push(evidence);
    else edge.declared = true;
  }
  for (const page of map.pages) {
    const current = node(page.location);
    current.pageIds.push(page.id);
    if (page.blocked) current.blocked = page.blocked;
  }
  for (const visit of map.visits) {
    const current = node(visit.location);
    current.visits.push(visit.id);
    if (!visit.start) {
      const previous = seen.get(visit.from);
      if (!previous) throw Error('Missing previous visit: ' + visit.from);
      // A fresh observation or direct route reset proves no navigation edge.
      if (visit.transition === 'navigate' || (!visit.transition && previous.location !== visit.location)) {
        connect('navigation', previous.location, visit.location, visit.action,
          { from: previous.id, to: visit.id });
      }
    }
    seen.set(visit.id, visit);
  }
  assignNavigation(map.visits, nodes);
  for (const link of map.links ?? []) {
    node(link.from);
    node(link.to);
    connect(link.kind, link.from, link.to, link.action);
  }
  if (location !== undefined && !nodes.has(location)) throw Error('Unknown location: ' + location);
  const selected = [...edges.values()].filter(edge =>
    location === undefined || edge.from === location || edge.to === location);
  const included = new Set([location]);
  for (const edge of selected) {
    included.add(edge.from);
    included.add(edge.to);
  }
  return {
    revision: map.revision, scenario: map.scenario,
    nodes: [...nodes.values()].filter(n => location === undefined || included.has(n.id)),
    edges: selected.map(edge => ({ ...edge, id: edgeId(edge) })),
  };
}
