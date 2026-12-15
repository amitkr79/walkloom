import { browserRouter, type RouterAdapter } from '../router';
import { registerStorageKey } from '../privacy/registry';

export { browserRouter, type RouterAdapter };

export interface MultiPageConfig {
  tourId: string;
  /** Router integration; defaults to `browserRouter()`. */
  router?: RouterAdapter;
  pages: PageConfig[];
  steps: MultiPageStepConfig[];
  persistence?: {
    /**
     * Web Storage area, or your own synchronous store (e.g. a cache hydrated from
     * your API at login and written through to it) for per-user, cross-device state.
     * It must be synchronous: state is read as each page loads.
     */
    storage?: 'localStorage' | 'sessionStorage' | MultiPageStorage;
    key?: string;
  };
  urlMatching?: 'exact' | 'startsWith' | 'regex';
  autoResume?: boolean;
  navigateOnPageComplete?: boolean;
  /** Prefetch the next page's URL through `router.prefetch` once a page becomes current. */
  prefetchNextPage?: boolean;
  onPageComplete?: (pageIndex: number, nextUrl: string | null) => void;
  onTourComplete?: () => void;
}

export interface PageConfig {
  url: string | RegExp;
  stepIds: string[];
}

export interface MultiPageStepConfig {
  id: string;
  target: string;
  title?: string;
  content?: string;
  placement?: string;
  [key: string]: unknown;
}

export interface MultiPageState {
  tourId: string;
  currentPageIndex: number;
  currentStepIndex: number;
  pagesVisited: number[];
  completedStepIds: string[];
  startedAt: number;
  status: 'active' | 'completed' | 'paused' | 'idle';
}

/** Synchronous key/value store for multi-page state (a subset of `Storage`). */
export type MultiPageStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const DEFAULT_KEY_PREFIX = 'walkloom_mp_';

/** Resolves the configured store; null when Web Storage is unavailable (SSR, privacy mode). */
function getStorage(
  type: 'localStorage' | 'sessionStorage' | MultiPageStorage,
): MultiPageStorage | null {
  if (typeof type !== 'string') return type;
  try {
    return type === 'sessionStorage' ? sessionStorage : localStorage;
  } catch {
    return null;
  }
}

export class MultiPageCoordinator {
  private config: MultiPageConfig;
  private state: MultiPageState;
  private storage: MultiPageStorage | null;
  /** Web Storage area name for the privacy registry; null for a custom store. */
  private readonly storageKind: 'localStorage' | 'sessionStorage' | null;
  private storageKey: string;
  private broadcastChannel: BroadcastChannel | null = null;
  private routeCleanup: (() => void) | null = null;
  private readonly router: RouterAdapter;
  private readonly regexCache = new Map<string, RegExp>();
  private readonly prefetched = new Set<string>();

  constructor(config: MultiPageConfig) {
    this.config = config;
    this.router = config.router ?? browserRouter();
    const storage = config.persistence?.storage ?? 'localStorage';
    this.storage = getStorage(storage);
    this.storageKind = typeof storage === 'string' ? storage : null;
    this.storageKey = config.persistence?.key ?? `${DEFAULT_KEY_PREFIX}${config.tourId}`;
    this.state = this.loadState() ?? this.createInitialState();

    this.initBroadcastChannel();
  }

  start(): void {
    this.state = this.createInitialState();
    this.state.status = 'active';
    this.state.startedAt = Date.now();
    this.saveState();
    this.broadcastState();
    this.listenForRouteChanges();
    this.prefetchNext();
  }

  resume(): void {
    const saved = this.loadState();
    if (!saved || saved.status === 'completed') return;

    this.state = saved;
    this.state.status = 'active';
    this.saveState();
    this.broadcastState();
    this.listenForRouteChanges();
    this.prefetchNext();
  }

  pause(): void {
    if (this.state.status !== 'active') return;
    this.state.status = 'paused';
    this.saveState();
    this.broadcastState();
  }

  onPageLoad(): void {
    const saved = this.loadState();
    if (!saved) return;
    if (saved.status !== 'active' && saved.status !== 'paused') return;

    this.state = saved;

    if (!this.isOnTourPage()) return;

    this.state.status = 'active';
    const pageIndex = this.findCurrentPageIndex();
    if (pageIndex >= 0) {
      this.state.currentPageIndex = pageIndex;
      if (!this.state.pagesVisited.includes(pageIndex)) {
        this.state.pagesVisited.push(pageIndex);
      }
    }

    this.saveState();
    this.listenForRouteChanges();
  }

  markStepCompleted(stepId: string): void {
    if (!this.state.completedStepIds.includes(stepId)) {
      this.state.completedStepIds.push(stepId);
    }

    const pageIndex = this.state.currentPageIndex;
    const page = this.config.pages[pageIndex];
    if (page) {
      const allPageStepsComplete = page.stepIds.every((id) =>
        this.state.completedStepIds.includes(id),
      );

      if (allPageStepsComplete) {
        this.onCurrentPageComplete();
      }
    }

    this.saveState();
    this.broadcastState();
  }

  getCurrentPageSteps(): MultiPageStepConfig[] {
    const pageIndex = this.findCurrentPageIndex();
    if (pageIndex < 0) return [];

    const page = this.config.pages[pageIndex];
    if (!page) return [];

    const stepMap = new Map(this.config.steps.map((s) => [s.id, s]));
    return page.stepIds
      .map((id) => stepMap.get(id))
      .filter((s): s is MultiPageStepConfig => s !== undefined);
  }

  getCurrentPageStepIds(): string[] {
    const pageIndex = this.findCurrentPageIndex();
    if (pageIndex < 0) return [];
    return this.config.pages[pageIndex]?.stepIds ?? [];
  }

  isOnTourPage(): boolean {
    return this.findCurrentPageIndex() >= 0;
  }

  getState(): MultiPageState {
    return { ...this.state };
  }

  getTotalProgress(): { completed: number; total: number; percentage: number } {
    const totalStepIds = this.config.pages.flatMap((p) => p.stepIds);
    const completed = this.state.completedStepIds.length;
    const total = totalStepIds.length;
    return {
      completed,
      total,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }

  getNextPageUrl(): string | null {
    const nextIndex = this.state.currentPageIndex + 1;
    if (nextIndex >= this.config.pages.length) return null;

    const nextPage = this.config.pages[nextIndex];
    if (!nextPage) return null;

    if (typeof nextPage.url === 'string') return nextPage.url;
    return null;
  }

  reset(): void {
    this.state = this.createInitialState();
    this.clearState();
    this.broadcastState();
    this.cleanupRouteListener();
  }

  destroy(): void {
    this.cleanupRouteListener();
    this.broadcastChannel?.close();
    this.broadcastChannel = null;
  }

  // ─── Route Matching ────────────────────────────────────

  private findCurrentPageIndex(): number {
    const currentPath = this.router.currentPath();

    for (let i = 0; i < this.config.pages.length; i++) {
      const page = this.config.pages[i];
      if (!page) continue;

      if (this.matchUrl(currentPath, page.url)) {
        return i;
      }
    }

    return -1;
  }

  private matchUrl(currentPath: string, pattern: string | RegExp): boolean {
    if (pattern instanceof RegExp) {
      return pattern.test(currentPath);
    }

    const mode = this.config.urlMatching ?? 'startsWith';

    switch (mode) {
      case 'exact':
        return currentPath === pattern;
      case 'startsWith':
        return currentPath.startsWith(pattern);
      case 'regex': {
        let re = this.regexCache.get(pattern);
        if (!re) this.regexCache.set(pattern, (re = new RegExp(pattern)));
        return re.test(currentPath);
      }
      default:
        return currentPath.startsWith(pattern);
    }
  }

  // ─── Page Lifecycle ────────────────────────────────────

  private onCurrentPageComplete(): void {
    const nextUrl = this.getNextPageUrl();
    const isLastPage = this.state.currentPageIndex >= this.config.pages.length - 1;

    this.config.onPageComplete?.(this.state.currentPageIndex, nextUrl);

    if (isLastPage) {
      this.state.status = 'completed';
      this.saveState();
      this.broadcastState();
      this.cleanupRouteListener();
      this.config.onTourComplete?.();
      return;
    }

    if (this.config.navigateOnPageComplete && nextUrl) {
      this.router.navigate(nextUrl);
    }
  }

  // ─── Route Change Detection ────────────────────────────

  private listenForRouteChanges(): void {
    this.cleanupRouteListener();

    const checkRoute = () => {
      const pageIndex = this.findCurrentPageIndex();
      if (pageIndex >= 0 && pageIndex !== this.state.currentPageIndex) {
        this.state.currentPageIndex = pageIndex;
        if (!this.state.pagesVisited.includes(pageIndex)) {
          this.state.pagesVisited.push(pageIndex);
        }
        this.saveState();
        this.broadcastState();
        this.prefetchNext();
      }
    };

    this.routeCleanup = this.router.subscribe?.(checkRoute) ?? null;
  }

  private prefetchNext(): void {
    const url = this.config.prefetchNextPage ? this.getNextPageUrl() : null;
    if (!url || !this.router.prefetch || this.prefetched.has(url)) return;
    this.prefetched.add(url);
    // Prefetching is an optimisation: a failure must never break the tour.
    try {
      void Promise.resolve(this.router.prefetch(url)).catch(() => {});
    } catch {
      /* ignore */
    }
  }

  private cleanupRouteListener(): void {
    this.routeCleanup?.();
    this.routeCleanup = null;
  }

  // ─── Cross-Tab Coordination ────────────────────────────

  private initBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;

    try {
      this.broadcastChannel = new BroadcastChannel(`walkloom_mp_${this.config.tourId}`);
      this.broadcastChannel.onmessage = (event: MessageEvent) => {
        const msg = event.data as { type: string; state?: MultiPageState };

        switch (msg.type) {
          case 'state-update':
            if (msg.state) {
              this.state = msg.state;
            }
            break;
          case 'tour-reset':
            this.state = this.createInitialState();
            break;
        }
      };
    } catch {
      // BroadcastChannel not supported
    }
  }

  private broadcastState(): void {
    try {
      this.broadcastChannel?.postMessage({
        type: 'state-update',
        state: this.state,
      });
    } catch {
      // ignore
    }
  }

  // ─── Persistence ───────────────────────────────────────

  private loadState(): MultiPageState | null {
    try {
      const raw = this.storage?.getItem(this.storageKey);
      if (!raw) return null;
      return JSON.parse(raw) as MultiPageState;
    } catch {
      return null;
    }
  }

  private saveState(): void {
    try {
      if (this.storageKind) registerStorageKey(this.storageKey, this.storageKind);
      this.storage?.setItem(this.storageKey, JSON.stringify(this.state));
    } catch {
      // storage unavailable or quota exceeded
    }
  }

  private clearState(): void {
    try {
      this.storage?.removeItem(this.storageKey);
    } catch {
      // ignore
    }
  }

  private createInitialState(): MultiPageState {
    return {
      tourId: this.config.tourId,
      currentPageIndex: Math.max(0, this.findCurrentPageIndex()),
      currentStepIndex: 0,
      pagesVisited: [],
      completedStepIds: [],
      startedAt: 0,
      status: 'idle',
    };
  }
}
