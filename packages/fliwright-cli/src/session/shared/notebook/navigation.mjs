import { crc32 } from 'node:zlib';

// Our viewport writer inserts one bounded tEXt chunk immediately after IHDR.
export function readNavigation(png) {
  if (png.length < 45 || png.toString('ascii', 12, 16) !== 'IHDR') return;
  const end = 41 + png.readUInt32BE(33);
  if (end > 120 || end + 4 > png.length) return;
  const data = png.subarray(37, end);
  const match = /^tEXtFliwright\.Navigation\0(\d+)\/(\d+)$/.exec(data.toString('latin1'));
  if (!match || crc32(data) !== png.readUInt32BE(end)) return;
  const index = Number(match[1]), count = Number(match[2]);
  if (Number.isSafeInteger(count) && count >= 2 && index < count) return { index, count };
}

// Resolve roots before descendants. A tab may first be reached via a deep
// link, then restored to a different view when the user switches back.
export function assignNavigation(visits, nodes) {
  const first = visits.findIndex(v => v.navigation);
  if (first < 0) return;
  const landing = visits[first];
  const { count } = landing.navigation;
  const previousVisit = visits[first - 1];
  // A recorded launch into the tab bar can anchor the group. A fresh
  // observation, restore or tab switch provides no common entry page.
  const entry = previousVisit?.start && !landing.start && landing.from === previousVisit.id &&
    (!landing.transition || landing.transition === 'navigate') && previousVisit.location !== landing.location &&
    !visits.some(v => v.location === previousVisit.location && v.navigation)
    ? previousVisit.location : undefined;
  const roots = new Map();
  for (const visit of visits) {
    const tab = visit.navigation;
    if (!tab || tab.count !== count || roots.has(tab.index)) continue;
    const page = nodes.get(visit.location);
    if (page.navigation) continue;
    roots.set(tab.index, visit.location);
    page.navigation = { role: 'tab', index: tab.index, ...(entry ? { parent: entry } : {}) };
  }
  let previous;
  for (const visit of visits) {
    const node = nodes.get(visit.location);
    const source = previous;
    previous = node;
    if (node.navigation) continue;
    const tab = visit.navigation;
    const parent = !visit.start && (!visit.transition || visit.transition === 'navigate') ? source : undefined;
    if (tab && tab.count === count && roots.has(tab.index)) {
      node.navigation = { role: 'child', index: tab.index, parent: roots.get(tab.index) };
    } else if (parent?.navigation && parent !== node) {
      node.navigation = { role: 'child', index: parent.navigation.index, parent: parent.id };
    }
  }
}
