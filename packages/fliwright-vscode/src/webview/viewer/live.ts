import { useEffect, useState } from 'react';
import type { TimelineNode } from '@fliwright/core';

export function useLiveClock(live: boolean): number | undefined {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [live]);
  return live ? now : undefined;
}

/** The latest active leaf is more informative than its still-open parent. */
export function activeStep(nodes: TimelineNode[]): TimelineNode | undefined {
  const active = nodes.filter(node => node.status === 'running');
  const parents = new Set(active.map(node => node.parentId));
  return active.reverse().find(node => !parents.has(node.id));
}
