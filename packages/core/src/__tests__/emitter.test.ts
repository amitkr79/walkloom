import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from '../events/emitter';

describe('EventEmitter', () => {
  it('should call handlers when events are emitted', () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();

    emitter.on('tour:start', handler);
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(handler).toHaveBeenCalledWith({ tourId: 'test', totalSteps: 3 });
  });

  it('should support multiple handlers for the same event', () => {
    const emitter = new EventEmitter();
    const handler1 = vi.fn();
    const handler2 = vi.fn();

    emitter.on('tour:start', handler1);
    emitter.on('tour:start', handler2);
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(handler1).toHaveBeenCalled();
    expect(handler2).toHaveBeenCalled();
  });

  it('should remove handler with returned unsubscribe function', () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();

    const unsub = emitter.on('tour:start', handler);
    unsub();
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(handler).not.toHaveBeenCalled();
  });

  it('should support once listeners', () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();

    emitter.once('tour:start', handler);
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });
    emitter.emit('tour:start', { tourId: 'test2', totalSteps: 5 });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ tourId: 'test', totalSteps: 3 });
  });

  it('should support wildcard listeners', () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();

    emitter.onAny(handler);
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });
    emitter.emit('tour:complete', { tourId: 'test', duration: 1000, stepsCompleted: 3 });

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledWith('tour:start', { tourId: 'test', totalSteps: 3 });
  });

  it('should maintain event history', () => {
    const emitter = new EventEmitter();

    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });
    emitter.emit('tour:complete', { tourId: 'test', duration: 1000, stepsCompleted: 3 });

    const history = emitter.getHistory();
    expect(history).toHaveLength(2);
    expect(history[0]!.event).toBe('tour:start');
    expect(history[1]!.event).toBe('tour:complete');
  });

  it('should remove all listeners for a specific event', () => {
    const emitter = new EventEmitter();
    const handler1 = vi.fn();
    const handler2 = vi.fn();

    emitter.on('tour:start', handler1);
    emitter.on('tour:start', handler2);
    emitter.off('tour:start');
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(handler1).not.toHaveBeenCalled();
    expect(handler2).not.toHaveBeenCalled();
  });

  it('should remove all listeners', () => {
    const emitter = new EventEmitter();
    const handler = vi.fn();
    const wildcard = vi.fn();

    emitter.on('tour:start', handler);
    emitter.onAny(wildcard);
    emitter.removeAllListeners();
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(handler).not.toHaveBeenCalled();
    expect(wildcard).not.toHaveBeenCalled();
  });

  it('should catch and log handler errors without breaking', () => {
    const emitter = new EventEmitter();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const goodHandler = vi.fn();

    emitter.on('tour:start', () => {
      throw new Error('handler error');
    });
    emitter.on('tour:start', goodHandler);

    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(goodHandler).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('should clear history', () => {
    const emitter = new EventEmitter();
    emitter.emit('tour:start', { tourId: 'test', totalSteps: 3 });

    expect(emitter.getHistory()).toHaveLength(1);
    emitter.clearHistory();
    expect(emitter.getHistory()).toHaveLength(0);
  });
});
