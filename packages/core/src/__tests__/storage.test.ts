import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PersistenceManager, type TourProgressData } from '../storage/storage';

const mockStorage = new Map<string, string>();

vi.stubGlobal('localStorage', {
  getItem: (key: string) => mockStorage.get(key) ?? null,
  setItem: (key: string, value: string) => mockStorage.set(key, value),
  removeItem: (key: string) => mockStorage.delete(key),
  get length() {
    return mockStorage.size;
  },
  key: (index: number) => Array.from(mockStorage.keys())[index] ?? null,
  clear: () => mockStorage.clear(),
});

describe('PersistenceManager', () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it('should save and retrieve progress', async () => {
    const manager = new PersistenceManager({ enabled: true });

    const progress: TourProgressData = {
      tourId: 'test-tour',
      currentStepIndex: 2,
      completedSteps: [0, 1],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    };

    await manager.saveProgress(progress);
    const result = await manager.getProgress('test-tour');

    expect(result).not.toBeNull();
    expect(result!.tourId).toBe('test-tour');
    expect(result!.currentStepIndex).toBe(2);
    expect(result!.completedSteps).toEqual([0, 1]);
  });

  it('should return null when persistence is disabled', async () => {
    const manager = new PersistenceManager({ enabled: false });

    await manager.saveProgress({
      tourId: 'test',
      currentStepIndex: 0,
      completedSteps: [],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    });

    const result = await manager.getProgress('test');
    expect(result).toBeNull();
  });

  it('should clear progress', async () => {
    const manager = new PersistenceManager({ enabled: true });

    await manager.saveProgress({
      tourId: 'test',
      currentStepIndex: 0,
      completedSteps: [],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    });

    await manager.clearProgress('test');
    const result = await manager.getProgress('test');
    expect(result).toBeNull();
  });

  it('should detect completed tours', async () => {
    const manager = new PersistenceManager({ enabled: true });

    await manager.saveProgress({
      tourId: 'test',
      currentStepIndex: 4,
      completedSteps: [0, 1, 2, 3, 4],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: true,
    });

    const isCompleted = await manager.isCompleted('test');
    expect(isCompleted).toBe(true);
  });

  it('should use custom key prefix', async () => {
    const manager = new PersistenceManager({ enabled: true, key: 'myapp' });

    await manager.saveProgress({
      tourId: 'test',
      currentStepIndex: 0,
      completedSteps: [],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    });

    expect(mockStorage.has('myapp:test')).toBe(true);
  });

  it('should expire old progress', async () => {
    const manager = new PersistenceManager({
      enabled: true,
      expiresAfter: '1s',
    });

    const oldTimestamp = Date.now() - 2000; // 2 seconds ago

    mockStorage.set(
      'walkloom:test',
      JSON.stringify({
        tourId: 'test',
        currentStepIndex: 2,
        completedSteps: [0, 1],
        skippedSteps: [],
        startedAt: oldTimestamp,
        lastActiveAt: oldTimestamp,
        completed: false,
      }),
    );

    const result = await manager.getProgress('test');
    expect(result).toBeNull();
  });

  it('should support custom storage adapter', async () => {
    const customStore = new Map<string, string>();
    const manager = new PersistenceManager({
      enabled: true,
      storage: 'custom',
      customStorage: {
        get: async (key) => customStore.get(key) ?? null,
        set: async (key, value) => {
          customStore.set(key, value);
        },
        remove: async (key) => {
          customStore.delete(key);
        },
      },
    });

    await manager.saveProgress({
      tourId: 'test',
      currentStepIndex: 1,
      completedSteps: [0],
      skippedSteps: [],
      startedAt: Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    });

    const result = await manager.getProgress('test');
    expect(result).not.toBeNull();
    expect(result!.currentStepIndex).toBe(1);
  });
});
