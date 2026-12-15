import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MultiPageCoordinator } from '../multipage';
import type { MultiPageConfig } from '../multipage';

function makeConfig(overrides?: Partial<MultiPageConfig>): MultiPageConfig {
  return {
    tourId: 'onboarding',
    pages: [
      { url: '/welcome', stepIds: ['step-1', 'step-2'] },
      { url: '/features', stepIds: ['step-3'] },
      { url: '/done', stepIds: ['step-4'] },
    ],
    steps: [
      { id: 'step-1', target: '#logo', title: 'Welcome' },
      { id: 'step-2', target: '#cta', title: 'CTA' },
      { id: 'step-3', target: '#features', title: 'Features' },
      { id: 'step-4', target: '#finish', title: 'Finish' },
    ],
    ...overrides,
  };
}

describe('MultiPageCoordinator', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'location', {
      value: { pathname: '/welcome', search: '', hash: '', href: '' },
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates with initial idle state', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    const state = coord.getState();
    expect(state.status).toBe('idle');
    expect(state.tourId).toBe('onboarding');
    coord.destroy();
  });

  it('starts tour and sets active state', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    const state = coord.getState();
    expect(state.status).toBe('active');
    expect(state.startedAt).toBeGreaterThan(0);
    coord.destroy();
  });

  it('pauses and resumes', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    coord.pause();
    expect(coord.getState().status).toBe('paused');
    coord.resume();
    expect(coord.getState().status).toBe('active');
    coord.destroy();
  });

  it('detects current page index', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    expect(coord.isOnTourPage()).toBe(true);

    const steps = coord.getCurrentPageSteps();
    expect(steps).toHaveLength(2);
    expect(steps[0]?.id).toBe('step-1');
    coord.destroy();
  });

  it('marks steps completed and tracks progress', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    coord.markStepCompleted('step-1');

    const progress = coord.getTotalProgress();
    expect(progress.completed).toBe(1);
    expect(progress.total).toBe(4);
    expect(progress.percentage).toBe(25);
    coord.destroy();
  });

  it('calls onPageComplete when all page steps done', () => {
    const onPageComplete = vi.fn();
    const coord = new MultiPageCoordinator(makeConfig({ onPageComplete }));
    coord.start();
    coord.markStepCompleted('step-1');
    coord.markStepCompleted('step-2');
    expect(onPageComplete).toHaveBeenCalledWith(0, '/features');
    coord.destroy();
  });

  it('completes tour when last page steps done', () => {
    const onTourComplete = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { pathname: '/done', search: '', hash: '', href: '' },
      writable: true,
    });
    const coord = new MultiPageCoordinator(makeConfig({ onTourComplete }));
    coord.start();
    coord.markStepCompleted('step-4');
    expect(coord.getState().status).toBe('completed');
    expect(onTourComplete).toHaveBeenCalled();
    coord.destroy();
  });

  it('persists state to localStorage', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    coord.markStepCompleted('step-1');
    coord.destroy();

    const raw = localStorage.getItem('walkloom_mp_onboarding');
    expect(raw).toBeTruthy();
    const persisted = JSON.parse(raw!);
    expect(persisted.completedStepIds).toContain('step-1');
  });

  it('loads persisted state on page load', () => {
    const coord1 = new MultiPageCoordinator(makeConfig());
    coord1.start();
    coord1.markStepCompleted('step-1');
    coord1.destroy();

    const coord2 = new MultiPageCoordinator(makeConfig());
    coord2.onPageLoad();
    expect(coord2.getState().status).toBe('active');
    expect(coord2.getState().completedStepIds).toContain('step-1');
    coord2.destroy();
  });

  it('resets clears state', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    coord.markStepCompleted('step-1');
    coord.reset();
    expect(coord.getState().status).toBe('idle');
    expect(coord.getState().completedStepIds).toHaveLength(0);
    expect(localStorage.getItem('walkloom_mp_onboarding')).toBeNull();
    coord.destroy();
  });

  it('returns next page URL', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    coord.start();
    expect(coord.getNextPageUrl()).toBe('/features');
    coord.destroy();
  });

  it('returns current page step IDs', () => {
    const coord = new MultiPageCoordinator(makeConfig());
    expect(coord.getCurrentPageStepIds()).toEqual(['step-1', 'step-2']);
    coord.destroy();
  });

  it('supports exact URL matching', () => {
    const coord = new MultiPageCoordinator(makeConfig({ urlMatching: 'exact' }));
    expect(coord.isOnTourPage()).toBe(true);

    Object.defineProperty(window, 'location', {
      value: { pathname: '/welcome/extra', search: '', hash: '', href: '' },
      writable: true,
    });
    const coord2 = new MultiPageCoordinator(makeConfig({ urlMatching: 'exact' }));
    expect(coord2.isOnTourPage()).toBe(false);
    coord.destroy();
    coord2.destroy();
  });

  it('supports regex URL matching', () => {
    const coord = new MultiPageCoordinator(
      makeConfig({
        pages: [
          { url: /^\/welcome/, stepIds: ['step-1'] },
          { url: /^\/features/, stepIds: ['step-3'] },
        ],
      }),
    );
    expect(coord.isOnTourPage()).toBe(true);
    coord.destroy();
  });
});

describe('router adapters', () => {
  it('navigates through a custom router instead of reloading', async () => {
    const { MultiPageCoordinator: Coordinator } = await import('../multipage');
    let path = '/a';
    const navigate = vi.fn((url: string) => {
      path = url;
    });
    const mp = new Coordinator({
      tourId: 'spa',
      router: { currentPath: () => path, navigate },
      navigateOnPageComplete: true,
      pages: [
        { url: '/a', stepIds: ['s1'] },
        { url: '/b', stepIds: ['s2'] },
      ],
      steps: [
        { id: 's1', target: 'x' },
        { id: 's2', target: 'y' },
      ],
    });
    mp.start();
    mp.markStepCompleted('s1');
    expect(navigate).toHaveBeenCalledWith('/b');
    mp.destroy();
  });

  it('does not clobber history wrappers installed after it', async () => {
    const { browserRouter } = await import('../multipage');
    const nav = (globalThis as { navigation?: unknown }).navigation;
    (globalThis as { navigation?: unknown }).navigation = undefined;
    const original = history.pushState;
    const unsubscribe = browserRouter().subscribe!(() => {});
    const later = function (this: History, ...args: Parameters<typeof history.pushState>) {
      original.apply(this, args);
    };
    history.pushState = later; // another library wraps after us
    unsubscribe();
    expect(history.pushState).toBe(later);
    history.pushState = original;
    (globalThis as { navigation?: unknown }).navigation = nav;
  });

  it('prefetches the next page once when prefetchNextPage is on', async () => {
    const { MultiPageCoordinator: Coordinator } = await import('../multipage');
    let path = '/a';
    let notify = () => {};
    const prefetch = vi.fn(() => Promise.reject(new Error('offline')));
    const mp = new Coordinator({
      tourId: 'prefetch',
      prefetchNextPage: true,
      router: {
        currentPath: () => path,
        navigate: () => {},
        prefetch,
        subscribe: (cb) => ((notify = cb), () => {}),
      },
      pages: [
        { url: '/a', stepIds: ['s1'] },
        { url: '/b', stepIds: ['s2'] },
        { url: '/c', stepIds: ['s3'] },
      ],
      steps: [
        { id: 's1', target: 'x' },
        { id: 's2', target: 'y' },
        { id: 's3', target: 'z' },
      ],
    });
    mp.start();
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenLastCalledWith('/b');
    path = '/b';
    notify();
    notify();
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch).toHaveBeenLastCalledWith('/c');
    mp.destroy();
  });

  it('does not prefetch unless asked', async () => {
    const { MultiPageCoordinator: Coordinator } = await import('../multipage');
    const prefetch = vi.fn();
    const mp = new Coordinator({
      tourId: 'no-prefetch',
      router: { currentPath: () => '/a', navigate: () => {}, prefetch },
      pages: [
        { url: '/a', stepIds: ['s1'] },
        { url: '/b', stepIds: ['s2'] },
      ],
      steps: [
        { id: 's1', target: 'x' },
        { id: 's2', target: 'y' },
      ],
    });
    mp.start();
    expect(prefetch).not.toHaveBeenCalled();
    mp.destroy();
  });

  it('browserRouter prefetches with a <link rel="prefetch">', async () => {
    const { browserRouter } = await import('../multipage');
    browserRouter().prefetch!('/next');
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]');
    expect(link?.getAttribute('href')).toBe('/next');
    link?.remove();
  });
});
