import { describe, expect, it } from 'vitest';
import { MultiPageCoordinator, type MultiPageStorage } from '../multipage';

describe('MultiPageCoordinator custom storage', () => {
  it('reads and writes state through a custom synchronous store', () => {
    const data = new Map<string, string>();
    const storage: MultiPageStorage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
    const router = { currentPath: () => '/a', navigate: () => {} };
    const config = {
      tourId: 'mp',
      router,
      pages: [{ url: '/a', stepIds: ['s1'] }],
      steps: [{ id: 's1', target: 'x' }],
      persistence: { storage, key: 'u1:mp' },
    };
    const first = new MultiPageCoordinator(config);
    first.start();
    expect(JSON.parse(data.get('u1:mp')!).status).toBe('active');
    expect(localStorage.getItem('u1:mp')).toBeNull();

    // A new page load resumes from the same store.
    expect(new MultiPageCoordinator(config).getState().status).toBe('active');
    first.destroy?.();
  });
});
