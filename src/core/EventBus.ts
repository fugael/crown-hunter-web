export interface EventBus<TEventMap extends Record<string, unknown>> {
  on<K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): () => void;
  once<K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): () => void;
  off<K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): void;
  emit<K extends keyof TEventMap>(event: K, payload: TEventMap[K]): void;
  clear(event?: keyof TEventMap): void;
  listenerCount(event?: keyof TEventMap): number;
}

export type CoreEventMap = {
  'simulation:tick': {
    tick: number;
    fixedDt: number;
    elapsedSimTime: number;
  };
  'simulation:timeScaleChanged': {
    previous: number;
    current: number;
  };
  'simulation:reset': {
    previousTickCount: number;
  };
};

export type BossEventMap = {
  'boss:stun_break': {
    bossId: 'blind_bell';
    x: number;
    y: number;
  };
  'boss:double_dive_chain': {
    bossId: 'blind_bell';
    diveStep: 2;
    gapSec: number;
    x: number;
    y: number;
  };
};

interface ListenerEntry<T> {
  handler: (payload: T) => void;
  once: boolean;
}

export function createEventBus<
  TEventMap extends Record<string, unknown>,
>(): EventBus<TEventMap> {
  const listenersByEvent = new Map<
    keyof TEventMap,
    Set<ListenerEntry<unknown>>
  >();

  const getOrCreateBucket = (
    event: keyof TEventMap,
  ): Set<ListenerEntry<unknown>> => {
    let bucket = listenersByEvent.get(event);
    if (!bucket) {
      bucket = new Set();
      listenersByEvent.set(event, bucket);
    }
    return bucket;
  };

  const addEntry = <K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
    once: boolean,
  ): (() => void) => {
    const bucket = getOrCreateBucket(event);
    const entry: ListenerEntry<unknown> = {
      handler: handler as (payload: unknown) => void,
      once,
    };
    bucket.add(entry);

    return () => {
      bucket.delete(entry);
      if (bucket.size === 0 && listenersByEvent.get(event) === bucket) {
        listenersByEvent.delete(event);
      }
    };
  };

  const on = <K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): (() => void) => addEntry(event, handler, false);

  const once = <K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): (() => void) => addEntry(event, handler, true);

  const off = <K extends keyof TEventMap>(
    event: K,
    handler: (payload: TEventMap[K]) => void,
  ): void => {
    const bucket = listenersByEvent.get(event);
    if (!bucket) return;

    const target = handler as (payload: unknown) => void;
    for (const entry of bucket) {
      if (entry.handler === target) {
        bucket.delete(entry);
      }
    }
    if (bucket.size === 0 && listenersByEvent.get(event) === bucket) {
      listenersByEvent.delete(event);
    }
  };

  const emit = <K extends keyof TEventMap>(
    event: K,
    payload: TEventMap[K],
  ): void => {
    const bucket = listenersByEvent.get(event);
    if (!bucket || bucket.size === 0) return;

    const snapshot = [...bucket];
    for (const entry of snapshot) {
      if (!bucket.has(entry)) continue;
      if (entry.once) {
        bucket.delete(entry);
        if (bucket.size === 0 && listenersByEvent.get(event) === bucket) {
          listenersByEvent.delete(event);
        }
      }
      entry.handler(payload);
    }
  };

  const clear = (event?: keyof TEventMap): void => {
    if (event === undefined) {
      for (const bucket of listenersByEvent.values()) {
        bucket.clear();
      }
      listenersByEvent.clear();
      return;
    }
    const bucket = listenersByEvent.get(event);
    if (bucket) {
      bucket.clear();
      listenersByEvent.delete(event);
    }
  };

  const listenerCount = (event?: keyof TEventMap): number => {
    if (event !== undefined) {
      return listenersByEvent.get(event)?.size ?? 0;
    }
    let total = 0;
    for (const bucket of listenersByEvent.values()) {
      total += bucket.size;
    }
    return total;
  };

  return {
    on,
    once,
    off,
    emit,
    clear,
    listenerCount,
  };
}

export function createCoreEventBus(): EventBus<CoreEventMap> {
  return createEventBus<CoreEventMap>();
}
