import { useEffect, useRef, useState } from 'react';
import { api } from './data.js';
import { queryKeyForPath, useCoalescedRefetch } from './query.js';

export interface RequestEvent {
  seq: number;
  at: number;
  kind: string;
  data: Record<string, unknown>;
}

type Connection = 'connecting' | 'connected' | 'reconnecting' | 'loading-history' | 'ended' | 'history-error';

export function useRequestEvents(requestId: string, finished: boolean) {
  const path = `/api/requests/${encodeURIComponent(requestId)}`;
  const refetch = useCoalescedRefetch();
  const cursor = useRef(0);
  const [events, setEvents] = useState<RequestEvent[]>([]);
  const [connection, setConnection] = useState<Connection>(finished ? 'loading-history' : 'connecting');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    const add = (batch: RequestEvent[]) => {
      const unseen = batch.filter(event => event.seq > cursor.current);
      if (!unseen.length) return;
      cursor.current = unseen.at(-1)!.seq;
      const visible = unseen.filter(event => event.kind !== 'worker-timeline-updated');
      if (visible.length) setEvents(previous => [...previous, ...visible]);
    };
    if (finished) {
      setConnection('loading-history');
      void (async () => {
        // Close the live stream and read past its cursor so the final events are retained.
        while (active) {
          const after = cursor.current;
          const { events: batch } = await api<{ events: RequestEvent[] }>(`${path}/events?after=${after}`);
          if (!active) return;
          add(batch);
          if (cursor.current === after) break;
        }
        if (active) setConnection('ended');
      })().catch(() => { if (active) setConnection('history-error'); });
      return () => { active = false; };
    }

    setConnection('connecting');
    const stream = new EventSource(`${path}/events`);
    const refresh = () => refetch({ queryKey: queryKeyForPath(path), exact: true });
    let flush: ReturnType<typeof setTimeout> | undefined;
    const pending: RequestEvent[] = [];
    function apply() {
      clearTimeout(flush);
      flush = undefined;
      const batch = pending.splice(0);
      const changed = batch.some(event => event.seq > cursor.current && event.kind !== 'log');
      add(batch);
      if (changed) refresh();
    }
    stream.onopen = () => {
      setConnection('connected');
      refresh();
    };
    stream.onerror = () => setConnection('reconnecting');
    stream.onmessage = ({data}) => {
      try {
        const event = JSON.parse(data) as RequestEvent;
        if (!event || !Number.isSafeInteger(event.seq) || !Number.isFinite(event.at) || typeof event.kind !== 'string' || !event.data) return;
        if (event.seq <= (pending.at(-1)?.seq ?? cursor.current)) return;
        pending.push(event);
        flush ??= setTimeout(apply, 25);
      } catch { /* Ignore malformed notifications. */ }
    };
    return () => {
      stream.close();
      clearTimeout(flush);
    };
  }, [path, finished, refetch, retry]);

  return { events, connection, retryHistory: () => setRetry(previous => previous + 1) };
}
