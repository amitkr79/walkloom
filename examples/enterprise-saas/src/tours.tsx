import { useEffect, useMemo, useState } from 'react';
import { createContent, httpSource, toTourConfig, type TourDocument } from '@walkloom/core/content';
import { Tour, useTour, useTourEngine } from '@walkloom/react';
import { attachRescue } from '@walkloom/ai/rescue';
import type { User } from '../shared/model.ts';
import { reporter } from './analytics.ts';
import { attachDevtools } from './devtools.ts';
import { logger, observe } from './observability.ts';
import { serverStorage } from './storage.ts';

/**
 * Tours delivered by the backend (`GET /api/tours`) through @walkloom/core/content:
 * ETag revalidation, polling, retry with backoff, audience rules, and a per-user
 * session cache so tours are available instantly on reload.
 */
export function useTourContent(user: User): TourDocument[] {
  const [docs, setDocs] = useState<TourDocument[]>([]);
  useEffect(() => {
    const content = createContent({
      source: httpSource({ url: '/api/tours', timeout: 8000 }),
      context: { user: { id: user.id, role: user.role, plan: user.plan, tenant: user.tenantId } },
      cache: { key: `${user.tenantId}:${user.id}`, storage: sessionStorage },
      onError: (error) => logger.warn('tour content', { error }),
    });
    const update = () => setDocs(content.eligible());
    const off = content.onChange(update);
    void content.ready.then(update);
    return () => {
      off();
      content.destroy();
    };
  }, [user.id, user.role, user.plan, user.tenantId]);
  return docs;
}

/** Renders one engine per eligible tour, wired for per-user persistence. */
export function Tours({ user, docs }: { user: User; docs: TourDocument[] }) {
  const context = useMemo(
    () => ({ user: { role: user.role, plan: user.plan } }),
    [user.role, user.plan],
  );
  return (
    <>
      {docs.map((doc) => {
        const config = toTourConfig(doc);
        const version = doc.version ?? '0';
        return (
          <Tour
            // A new version remounts the engine with fresh state.
            key={`${doc.id}@${version}`}
            {...config}
            id={doc.id}
            // Step-level `when: { userRole }` reads `context.user.role`.
            context={context}
            trigger={doc.id === 'onboarding' ? 'first-visit' : 'manual'}
            persistence={{
              enabled: true,
              storage: 'custom',
              customStorage: serverStorage,
              // Version in the key: bumping a tour's version restarts it for everyone.
              key: `wl@${version}`,
              resumeOnReturn: true,
            }}
            behavior={{ ...config.behavior, onTargetMissing: 'skip', targetTimeout: 3000 }}
            onError={(error, ctx) =>
              logger.error('tour onError', { tourId: doc.id, error, ...ctx })
            }
          />
        );
      })}
      {docs.map((doc) => (
        <TourWiring key={doc.id} id={doc.id} />
      ))}
    </>
  );
}

/** Attaches analytics, error forwarding and (dev only) devtools to a live engine. */
function TourWiring({ id }: { id: string }) {
  const engine = useTourEngine(id);
  useEffect(() => {
    if (!engine) return;
    const offAnalytics = reporter.attach(engine);
    const offObserve = observe(engine);
    let offDevtools: (() => void) | undefined;
    let disposed = false;
    void attachDevtools(engine).then((off) => (disposed ? off() : (offDevtools = off)));
    return () => {
      disposed = true;
      offAnalytics();
      offObserve();
      offDevtools?.();
    };
  }, [engine]);
  return null;
}

/**
 * Offers the billing walkthrough when an admin rage-clicks or dead-clicks around
 * billing (`@walkloom/ai/rescue`: runs locally, no LLM involved).
 */
export function useBillingRescue(enabled: boolean): void {
  const engine = useTourEngine('billing-basics');
  useEffect(() => {
    if (!enabled || !engine) return;
    const watcher = attachRescue({
      tours: [
        {
          id: 'billing-basics',
          title: 'Show me how billing works',
          tour: engine,
          target: 'billing-plan',
          keywords: ['billing', 'invoice', 'plan', 'seats'],
        },
      ],
      isTourActive: () => engine.isActive,
      onSignal: (signal) =>
        reporter.report({
          type: 'frustration',
          tourId: 'billing-basics',
          data: { kind: signal.kind },
        }),
    });
    return () => watcher.destroy();
  }, [enabled, engine]);
}

/** "Help" menu: lists the tours this user is eligible for. */
export function TourMenu({ docs }: { docs: TourDocument[] }) {
  return (
    <div className="tour-menu">
      {docs.map((doc) => (
        <TourButton key={doc.id} id={doc.id} label={doc.steps[0]?.title ?? doc.id} />
      ))}
    </div>
  );
}

function TourButton({ id, label }: { id: string; label: string }) {
  const { start, isReady, isActive } = useTour(id);
  return (
    <button type="button" disabled={!isReady || isActive} onClick={() => void start(0)}>
      {label}
    </button>
  );
}
