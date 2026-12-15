import { describe, it, expect, vi } from 'vitest';
import { Subject } from 'rxjs';
import { angularRouter } from '../router';

describe('angularRouter', () => {
  it('reads url, navigates and reports NavigationEnd only', () => {
    const events = new Subject<unknown>();
    const router = { url: '/a', navigateByUrl: vi.fn(() => Promise.resolve(true)), events };
    const adapter = angularRouter(router);
    expect(adapter.currentPath()).toBe('/a');
    adapter.navigate('/b');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/b');

    const onChange = vi.fn();
    const off = adapter.subscribe!(onChange);
    events.next({ type: 0 }); // NavigationStart
    events.next(null);
    events.next({ type: 1 }); // NavigationEnd
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    expect(events.observed).toBe(false);
  });
});
