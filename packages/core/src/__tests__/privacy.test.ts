import { describe, it, expect, beforeEach } from 'vitest';
import { exportUserData, deleteUserData, registerStorageKey } from '../privacy';
import { resetRegistryCache, REGISTRY_KEY } from '../privacy/registry';
import { PersistenceManager } from '../storage';
import { MultiPageCoordinator } from '../multipage';

function clearCookies() {
  for (const part of document.cookie.split('; ')) {
    const name = part.split('=')[0];
    if (name) document.cookie = `${name}=;max-age=-1;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  }
}

const progress = (tourId: string) => ({
  tourId,
  currentStepIndex: 1,
  completedSteps: [0],
  skippedSteps: [],
  startedAt: 1,
  lastActiveAt: 1,
  completed: false,
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearCookies();
  resetRegistryCache();
});

describe('cookie persistence', () => {
  it('round-trips tour ids containing pattern characters, and reads exactly that cookie', async () => {
    const pm = new PersistenceManager({ enabled: true, storage: 'cookie' });
    document.cookie = 'walkloom%3Aonboardingxv2=decoy;path=/'; // would match /onboarding.v2/ as a regex
    await pm.saveProgress(progress('onboarding.v2'));
    await pm.saveProgress(progress('a+b(c)'));
    expect((await pm.getProgress('onboarding.v2'))?.tourId).toBe('onboarding.v2');
    expect((await pm.getProgress('a+b(c)'))?.tourId).toBe('a+b(c)');
    await pm.clearProgress('onboarding.v2');
    expect(await pm.getProgress('onboarding.v2')).toBeNull();
  });
});

describe('exportUserData / deleteUserData', () => {
  it('finds prefixed keys in every store, and leaves the app’s own data alone', async () => {
    localStorage.setItem('walkloom_trigger_x', '{"shows":2}');
    sessionStorage.setItem('__walkloom_test__', '1');
    localStorage.setItem('app-theme', 'dark');
    await new PersistenceManager({ enabled: true, storage: 'cookie' }).saveProgress(progress('t'));

    const { items } = exportUserData();
    expect(items.map((i) => `${i.storage} ${i.key}`).sort()).toEqual([
      'cookie walkloom:t',
      'localStorage walkloom_trigger_x',
      'sessionStorage __walkloom_test__',
    ]);
    expect(items.find((i) => i.key === 'walkloom_trigger_x')!.value).toEqual({ shows: 2 });

    const { removed } = deleteUserData();
    expect(removed).toHaveLength(3);
    expect(exportUserData().items).toEqual([]);
    expect(document.cookie).not.toContain('walkloom');
    expect(localStorage.getItem('app-theme')).toBe('dark');
  });

  it('finds custom-named keys written in an earlier session', async () => {
    await new PersistenceManager({ enabled: true, key: 'myapp-tours' }).saveProgress(progress('t'));
    new MultiPageCoordinator({
      tourId: 'mp',
      pages: [{ url: '/', stepIds: ['s'] }],
      steps: [{ id: 's', target: 'x' }],
      persistence: { key: 'mp-state', storage: 'sessionStorage' },
    }).start();
    registerStorageKey('dismissed-hints');
    localStorage.setItem('dismissed-hints', '[]');

    resetRegistryCache(); // a page reload: only what was persisted survives
    const keys = exportUserData()
      .items.map((i) => `${i.storage} ${i.key}`)
      .sort();
    expect(keys).toEqual([
      'localStorage dismissed-hints',
      'localStorage myapp-tours:t',
      'sessionStorage mp-state',
    ]);
    expect(keys).not.toContain(`localStorage ${REGISTRY_KEY}`);

    deleteUserData();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('accepts extra prefixes and keys, and survives blocked storage', () => {
    localStorage.setItem('legacy_tour_1', 'x');
    localStorage.setItem('exact-key', 'y');
    expect(
      deleteUserData({ prefixes: ['legacy_tour_'], keys: ['exact-key'] }).removed,
    ).toHaveLength(2);
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')!;
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      expect(() => exportUserData()).not.toThrow();
      expect(() => deleteUserData()).not.toThrow();
    } finally {
      Object.defineProperty(window, 'sessionStorage', original);
    }
  });
});
