import { describe, expect, it } from 'vitest';
import { createCoreEventBus } from '../../src/core/EventBus';

describe('EventBus', () => {
  it('supports on, emit, unsubscribe, off, once, clear, and listenerCount', () => {
    const bus = createCoreEventBus();
    const received: number[] = [];
    const onceReceived: number[] = [];

    const onTick = (payload: {
      tick: number;
      fixedDt: number;
      elapsedSimTime: number;
    }) => {
      received.push(payload.tick);
    };

    const unsub = bus.on('simulation:tick', onTick);
    bus.once('simulation:reset', (payload) => {
      onceReceived.push(payload.previousTickCount);
    });

    expect(bus.listenerCount('simulation:tick')).toBe(1);
    expect(bus.listenerCount('simulation:reset')).toBe(1);
    expect(bus.listenerCount()).toBe(2);

    bus.emit('simulation:tick', {
      tick: 1,
      fixedDt: 1 / 60,
      elapsedSimTime: 1 / 60,
    });
    bus.emit('simulation:reset', { previousTickCount: 1 });
    bus.emit('simulation:reset', { previousTickCount: 2 });

    expect(received).toEqual([1]);
    expect(onceReceived).toEqual([1]);
    expect(bus.listenerCount('simulation:reset')).toBe(0);

    unsub();
    bus.emit('simulation:tick', {
      tick: 2,
      fixedDt: 1 / 60,
      elapsedSimTime: 2 / 60,
    });
    expect(received).toEqual([1]);

    bus.on('simulation:tick', onTick);
    bus.off('simulation:tick', onTick);
    expect(bus.listenerCount('simulation:tick')).toBe(0);

    bus.on('simulation:tick', onTick);
    bus.on('simulation:timeScaleChanged', () => {});
    bus.clear('simulation:tick');
    expect(bus.listenerCount('simulation:tick')).toBe(0);
    expect(bus.listenerCount()).toBe(1);

    bus.clear();
    expect(bus.listenerCount()).toBe(0);
  });

  it('handles listener mutation safely during emit', () => {
    const bus = createCoreEventBus();
    const calls: string[] = [];

    let unsubA: () => void = () => {};
    const handlerB = () => {
      calls.push('B');
    };
    const handlerA = () => {
      calls.push('A');
      unsubA();
    };

    unsubA = bus.on('simulation:reset', handlerA);
    bus.on('simulation:reset', handlerB);

    bus.emit('simulation:reset', { previousTickCount: 10 });
    expect(calls).toEqual(['A', 'B']);
    expect(bus.listenerCount('simulation:reset')).toBe(1);

    calls.length = 0;
    const handlerC = () => {
      calls.push('C');
      bus.off('simulation:reset', handlerB);
    };
    bus.clear();
    bus.on('simulation:reset', handlerC);
    bus.on('simulation:reset', handlerB);

    bus.emit('simulation:reset', { previousTickCount: 11 });
    expect(calls).toEqual(['C']);
    expect(bus.listenerCount('simulation:reset')).toBe(1);
  });

  it('isolates separate createCoreEventBus instances', () => {
    const busA = createCoreEventBus();
    const busB = createCoreEventBus();

    const seenA: number[] = [];
    const seenB: number[] = [];

    busA.on('simulation:timeScaleChanged', (p) => seenA.push(p.current));
    busB.on('simulation:timeScaleChanged', (p) => seenB.push(p.current));

    busA.emit('simulation:timeScaleChanged', { previous: 1, current: 0.4 });

    expect(seenA).toEqual([0.4]);
    expect(seenB).toEqual([]);
  });

  it('stops remaining in-flight listeners when clear(event) or clear() is called during emit', () => {
    const bus = createCoreEventBus();
    const calls: string[] = [];

    bus.on('simulation:reset', () => {
      calls.push('first-clear-event');
      bus.clear('simulation:reset');
    });
    bus.on('simulation:reset', () => {
      calls.push('second-should-not-run');
    });

    bus.emit('simulation:reset', { previousTickCount: 5 });
    expect(calls).toEqual(['first-clear-event']);
    expect(bus.listenerCount('simulation:reset')).toBe(0);

    calls.length = 0;
    bus.on('simulation:reset', () => {
      calls.push('first-clear-all');
      bus.clear();
    });
    bus.on('simulation:reset', () => {
      calls.push('second-should-not-run-all');
    });

    bus.emit('simulation:reset', { previousTickCount: 6 });
    expect(calls).toEqual(['first-clear-all']);
    expect(bus.listenerCount()).toBe(0);
  });

  it('does not allow a stale unsubscribe function to delete a recreated bucket', () => {
    const bus = createCoreEventBus();
    const calls: string[] = [];

    const unsub1 = bus.on('simulation:reset', () => {
      calls.push('fn1');
    });
    bus.clear('simulation:reset');
    bus.on('simulation:reset', () => {
      calls.push('fn2');
    });

    unsub1();
    expect(bus.listenerCount('simulation:reset')).toBe(1);

    bus.emit('simulation:reset', { previousTickCount: 9 });
    expect(calls).toEqual(['fn2']);
    expect(bus.listenerCount('simulation:reset')).toBe(1);
  });
});
