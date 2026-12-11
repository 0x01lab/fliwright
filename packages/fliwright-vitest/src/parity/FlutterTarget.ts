import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page, ParityCallContext, ParityJson, ParityReadiness, TargetAdapter } from '@fliwright/core';

type Action<T> = {
  validate(args: ParityJson): boolean;
  run(fixtures: T, args: ParityJson, context: ParityCallContext): Promise<void>;
};
type Observation<T> = {
  kind: 'text' | 'value' | 'enabled';
  locator(fixtures: T): Locator;
};

export interface FlutterParityBindings<T> {
  build: string;
  prepare?(fixtures: T, context: ParityCallContext): Promise<void>;
  readiness(fixtures: T, context: ParityCallContext): Promise<ParityReadiness>;
  actions: Readonly<Record<string, Action<T>>>;
  observations: Readonly<Record<string, Observation<T>>>;
}

export function createFlutterTarget<T extends { page: Page }>(
  bindings: FlutterParityBindings<T>, fixtures: T,
  runtime: Pick<import('@fliwright/core').TargetSession, 'runtime' | 'bridgeProtocolVersion'>,
  onUndrained: () => Promise<void>,
): TargetAdapter {
  return {
    contractVersion: 1,
    kind: 'flutter',
    actions: Object.fromEntries(Object.entries(bindings.actions).map(([id, action]) => [id, action.validate])),
    observations: new Set(Object.keys(bindings.observations)),
    async open() {
      let pending: Promise<unknown> | undefined;
      function track<TValue>(context: ParityCallContext, work: () => Promise<TValue>): Promise<TValue> {
        context.signal.throwIfAborted();
        const value = work();
        pending = value;
        return value.finally(() => { if (pending === value) pending = undefined; });
      }
      return {
        build: bindings.build,
        ...runtime,
        capabilities: new Set(['text', 'value', 'enabled', 'screenshot', 'readiness']),
        prepare: bindings.prepare && (context => track(context, () => bindings.prepare!(fixtures, context))),
        readReadiness: context => track(context, () => bindings.readiness(fixtures, context)),
        perform: (id, args, context) => track(context, () => bindings.actions[id].run(fixtures, args, context)),
        observe: (id, context) => track(context, async () => {
          const observation = bindings.observations[id];
          const locator = observation.locator(fixtures);
          while (true) {
            context.signal.throwIfAborted();
            const widget = await locator.readUnique();
            if (widget) {
              const raw = observation.kind === 'enabled' ? widget.properties.enabled : widget.text;
              if (observation.kind === 'enabled' ? typeof raw !== 'boolean' : typeof raw !== 'string') {
                throw new Error(`Flutter widget ${locator.selectorString} did not expose ${observation.kind}`);
              }
              return { raw: raw as string | boolean, source: 'Flutter widget tree', locator: locator.selectorString, observedAt: Date.now() };
            }
            await delay(50, undefined, { signal: context.signal });
          }
        }),
        screenshot: context => track(context, () => fixtures.page.screenshot()),
        async close(context) {
          if (!pending) return;
          const controller = new AbortController();
          const signal = AbortSignal.any([context.signal, controller.signal]);
          try {
            const drained = await Promise.race([
              pending.then(() => true, () => true),
              delay(Math.max(0, context.deadlineMs - Date.now() - 1000), false, { signal }),
            ]);
            if (drained) return;
            await onUndrained();
            throw new Error('The pending Flutter operation could not be drained before cleanup');
          } finally { controller.abort(); }
        },
      };
    },
  };
}
