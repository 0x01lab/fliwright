import { notifyManager, QueryClient, QueryClientProvider, useQuery, useQueryClient, type QueryFilters } from '@tanstack/react-query';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './data.js';

// Notify subscribers in a microtask so a fetched response renders in the same task it resolves.
notifyManager.setScheduler(queueMicrotask);

/** One cache key per REST path. Query keys are the only client-side identity for a resource. */
export function queryKeyForPath(path: string) {
  return ['resource', path] as const;
}

export function createCloudQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 0,
      },
    },
  });
}

export function CloudProviders({
  client,
  children,
}: {
  client?: QueryClient;
  children: ReactNode;
}) {
  const [owned] = useState(createCloudQueryClient);
  return <QueryClientProvider client={client ?? owned}>{children}</QueryClientProvider>;
}

/**
 * Reads one REST resource through the shared query cache.
 * `refresh` keeps the previous polling cadence; `update` writes a local response back into the cache.
 */
export function useResource<T>(path: string, refresh = 0, enabled = true) {
  const client = useQueryClient();
  const queryKey = useMemo(() => queryKeyForPath(path), [path]);
  const query = useQuery({
    queryKey,
    queryFn: () => api<T>(path),
    enabled,
    refetchInterval: refresh || false,
  });
  const update = useCallback(
    (next: T | ((previous: T | undefined) => T | undefined)) => {
      client.setQueryData<T | undefined>(queryKey, previous =>
        typeof next === 'function' ? (next as (previous: T | undefined) => T | undefined)(previous) : next);
    },
    [client, queryKey],
  );
  const reload = useCallback(() => { void query.refetch(); }, [query.refetch]);
  return {
    data: query.data,
    error: query.error
      ? query.error instanceof Error ? query.error.message : String(query.error)
      : '',
    update,
    reload,
  };
}

/**
 * Refetches matching active queries, collapsing events that arrive while a request is in flight
 * into one follow-up read of the latest server state.
 */
export function useCoalescedRefetch() {
  const client = useQueryClient();
  const state = useRef({ running: false, pending: false });
  useEffect(() => {
    state.current = { running: false, pending: false };
    return () => { state.current = { running: false, pending: false }; };
  }, [client]);
  return useCallback((filters?: QueryFilters) => {
    const run = () => {
      state.current.running = true;
      void client.refetchQueries(filters, { cancelRefetch: false }).finally(() => {
        state.current.running = false;
        if (state.current.pending) {
          state.current.pending = false;
          run();
        }
      });
    };
    if (state.current.running) state.current.pending = true;
    else run();
  }, [client]);
}

/**
 * Refetches cached resources when the server pushes an event.
 * `match` limits the refresh to paths with that prefix; omit it to refresh everything.
 */
export function InvalidationStream({
  url,
  enabled = true,
  match,
}: {
  url: string;
  enabled?: boolean;
  match?: string;
}) {
  const refetch = useCoalescedRefetch();
  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource(url);
    source.onmessage = () => {
      refetch(
        match
          ? {
              predicate: query =>
                String(query.queryKey[1] ?? '').startsWith(match),
            }
          : undefined,
      );
    };
    return () => source.close();
  }, [enabled, match, refetch, url]);
  return null;
}
