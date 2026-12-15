/**
 * Feature flags gate tours (`flag: "new-billing"`, or `"!legacy-ui"` to require a flag to be off).
 * Adapters read only the client you pass, so no flag SDK becomes a dependency.
 */
export interface FlagProvider {
  isEnabled(key: string): boolean;
  /** Calls `onChange` when flag values may have changed; returns an unsubscribe function. */
  subscribe?(onChange: () => void): () => void;
}

/** Fixed flags, e.g. from server-rendered config or tests. */
export function staticFlags(flags: Record<string, boolean>): FlagProvider {
  return { isEnabled: (key) => flags[key] === true };
}

/** LaunchDarkly JS client SDK: `launchDarklyFlags(ldClient)`. */
export function launchDarklyFlags(client: {
  variation(key: string, defaultValue: boolean): unknown;
  on(event: 'change', handler: () => void): void;
  off(event: 'change', handler: () => void): void;
}): FlagProvider {
  return {
    isEnabled: (key) => client.variation(key, false) === true,
    subscribe(onChange) {
      const handler = () => onChange();
      client.on('change', handler);
      return () => client.off('change', handler);
    },
  };
}

/** Statsig (`@statsig/js-client`): `statsigFlags(client)`; gates map to flags. */
export function statsigFlags(client: {
  checkGate(gate: string): boolean;
  $on?(event: 'values_updated', handler: () => void): void;
  $off?(event: 'values_updated', handler: () => void): void;
}): FlagProvider {
  return {
    isEnabled: (key) => client.checkGate(key) === true,
    subscribe(onChange) {
      const handler = () => onChange();
      client.$on?.('values_updated', handler);
      return () => client.$off?.('values_updated', handler);
    },
  };
}

/**
 * Flagsmith: `flagsmithFlags(flagsmith)`. Flagsmith reports changes only through `init`'s
 * `onChange`, so call `flags.refresh()` from there.
 */
export function flagsmithFlags(client: {
  hasFeature(key: string): boolean;
}): FlagProvider & { refresh(): void } {
  const listeners = new Set<() => void>();
  return {
    isEnabled: (key) => client.hasFeature(key) === true,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    refresh: () => [...listeners].forEach((l) => l()),
  };
}

/** Evaluates a document's flag expression; a throwing provider counts as "off". */
export function flagAllows(provider: FlagProvider | undefined, flag: string | undefined): boolean {
  if (!flag) return true;
  const negate = flag.startsWith('!');
  const key = negate ? flag.slice(1) : flag;
  if (!provider) return negate; // unknown flags are off
  let on = false;
  try {
    on = provider.isEnabled(key);
  } catch {
    on = false;
  }
  return negate ? !on : on;
}
