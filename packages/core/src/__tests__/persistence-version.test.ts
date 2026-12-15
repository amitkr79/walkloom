import { beforeEach, describe, expect, it } from 'vitest';
import { PersistenceManager, type TourProgressData } from '../storage/storage';

const progress = (over: Partial<TourProgressData> = {}): TourProgressData => ({
  tourId: 't',
  currentStepIndex: 3,
  completedSteps: [0, 1, 2],
  skippedSteps: [],
  startedAt: 1,
  lastActiveAt: 1,
  completed: false,
  ...over,
});

describe('PersistenceManager versioning', () => {
  beforeEach(() => localStorage.clear());

  it('stamps the tour version on saved progress', async () => {
    await new PersistenceManager({ enabled: true }, '2').saveProgress(progress());
    expect(JSON.parse(localStorage.getItem('walkloom:t')!).version).toBe('2');
  });

  it('discards unfinished progress saved by another version', async () => {
    await new PersistenceManager({ enabled: true }, '1').saveProgress(progress());
    const v2 = new PersistenceManager({ enabled: true }, '2');
    expect(await v2.getProgress('t')).toBeNull();
    expect(localStorage.getItem('walkloom:t')).toBeNull();
  });

  it('keeps completed and dismissed records across versions', async () => {
    await new PersistenceManager({ enabled: true }, '1').saveProgress(
      progress({ completed: true }),
    );
    expect((await new PersistenceManager({ enabled: true }, '2').getProgress('t'))?.completed).toBe(
      true,
    );
  });

  it('accepts legacy records without a version', async () => {
    localStorage.setItem('walkloom:t', JSON.stringify(progress()));
    expect(
      (await new PersistenceManager({ enabled: true }, '2').getProgress('t'))?.currentStepIndex,
    ).toBe(3);
  });

  it('clearAll removes only keys under the exact prefix', async () => {
    localStorage.setItem('walkloom:a', '{}');
    localStorage.setItem('walkloomish', 'keep');
    await new PersistenceManager({ enabled: true }).clearAll();
    expect(localStorage.getItem('walkloom:a')).toBeNull();
    expect(localStorage.getItem('walkloomish')).toBe('keep');
  });
});
