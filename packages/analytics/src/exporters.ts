import type { AnalyticsEvent, AnalyticsExporter, AnalyticsPayload } from './reporter';

type Properties = Record<string, unknown>;

function toProperties(event: AnalyticsEvent, payload: AnalyticsPayload): Properties {
  return {
    tour_id: event.tourId,
    ...(event.stepId ? { step_id: event.stepId } : {}),
    session_id: payload.sessionId,
    ...event.data,
  };
}

/**
 * Adapter for any SDK with a `track(name, properties)` style call:
 *
 * - Segment:   `trackExporter((n, p) => analytics.track(n, p))`
 * - PostHog:   `trackExporter((n, p) => posthog.capture(n, p))`
 * - Mixpanel:  `trackExporter((n, p) => mixpanel.track(n, p))`
 * - Amplitude: `trackExporter((n, p) => amplitude.track(n, p))`
 *
 * Event names are prefixed (default `walkloom_`) so they group together.
 */
export function trackExporter(
  track: (name: string, properties: Properties) => unknown,
  options: { prefix?: string } = {},
): AnalyticsExporter {
  const prefix = options.prefix ?? 'walkloom_';
  return (payload) => {
    for (const event of payload.events) track(prefix + event.type, toProperties(event, payload));
  };
}

/**
 * Google Analytics 4 via `gtag`. GA4 requires event and parameter names of at
 * most 40 characters and primitive values, so both are normalized.
 */
export function ga4Exporter(
  gtag: (command: 'event', name: string, params: Properties) => void,
  options: { prefix?: string } = {},
): AnalyticsExporter {
  const prefix = options.prefix ?? 'walkloom_';
  const clip = (s: string) => s.slice(0, 40);
  return (payload) => {
    for (const event of payload.events) {
      const params: Properties = {};
      for (const [key, value] of Object.entries(toProperties(event, payload))) {
        if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
          params[clip(key)] = value;
      }
      gtag('event', clip(prefix + event.type), params);
    }
  };
}

/** Logs batches to the console. For development. */
export function consoleExporter(): AnalyticsExporter {
  return (payload) => {
    console.groupCollapsed(`[WalkLoom analytics] ${payload.events.length} event(s)`);
    console.table(
      payload.events.map((e) => ({
        type: e.type,
        tour: e.tourId,
        step: e.stepId ?? '',
        ...e.data,
      })),
    );
    console.groupEnd();
  };
}

/** RFC 4180 CSV of events (one row per event; `data` flattened to JSON). */
export function eventsToCSV(events: AnalyticsEvent[]): string {
  const escape = (value: unknown) => {
    const s = value === undefined || value === null ? '' : String(value);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = events.map((e) =>
    [new Date(e.timestamp).toISOString(), e.type, e.tourId, e.stepId ?? '', JSON.stringify(e.data)]
      .map(escape)
      .join(','),
  );
  return ['timestamp,type,tour_id,step_id,data', ...rows].join('\r\n');
}
