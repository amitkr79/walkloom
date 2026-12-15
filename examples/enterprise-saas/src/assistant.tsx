import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { NavigatorRuntime, NavigatorState, VerifiedIntent } from '@walkloom/ai/assistant';
import { WalkLoomUI } from '@walkloom/ui';
import type { User } from '../shared/model.ts';
import { reporter } from './analytics.ts';
import { api } from './api.ts';
import { cspNonce } from './csp.ts';
import { logger } from './observability.ts';

/**
 * Author-verified answers. Tier 1 matches these locally (no network, no LLM);
 * only unmatched questions escalate to `/api/ai/ask`, and only when the server
 * has a key. The browser never holds one.
 */
const INTENTS: VerifiedIntent[] = [
  {
    id: 'create-project',
    title: 'Create a project',
    phrases: ['create a project', 'new project', 'start a project', 'add project'],
    steps: [{ target: 'new-project', title: 'New project', content: 'Click here to create one.' }],
  },
  {
    id: 'invite-member',
    title: 'Invite a teammate',
    phrases: ['invite someone', 'invite a teammate', 'add a member', 'add user', 'invite people'],
    steps: [
      { target: 'nav-settings', title: 'Settings', content: 'Team settings live here.' },
      { target: 'settings-members', title: 'Members', content: 'Invite people and set roles.' },
    ],
  },
  {
    id: 'download-invoice',
    title: 'Download an invoice',
    phrases: ['download invoice', 'get my invoice', 'billing history', 'receipt'],
    steps: [
      { target: 'billing-invoices', title: 'Invoices', content: 'Each invoice has a PDF link.' },
    ],
  },
];

/** The navigator runtime is code-split: it loads on the first question, not on page load. */
async function createRuntime(user: User, aiEnabled: boolean): Promise<NavigatorRuntime> {
  const { createNavigator } = await import('@walkloom/ai/assistant');
  return createNavigator({
    // Members never get admin-only answers.
    intents: user.role === 'admin' ? INTENTS : INTENTS.filter((i) => i.id === 'create-project'),
    // Tier 2: POSTs to /api/ai/ask. Omitted when the server has no key.
    proxyBaseUrl: aiEnabled ? '/api/ai' : undefined,
    maxProxyCallsPerSession: 10,
    persistKey: false,
    unverifiedMessage: aiEnabled
      ? 'I could not find a verified answer for that.'
      : 'I only know a few verified workflows (AI escalation is disabled on this server).',
    engineConfig: { behavior: { targetTimeout: 3000 } },
    onAttachEngine: async (engine) => {
      const ui = new WalkLoomUI(engine, { nonce: cspNonce });
      engine.on('tour:destroy', () => ui.destroy());
      await ui.init();
    },
    onTelemetry: (event) => reporter.reportAssistant(event),
  });
}

export function Assistant({ user }: { user: User }) {
  const [aiEnabled, setAiEnabled] = useState(false);
  const [state, setState] = useState<NavigatorState | null>(null);
  const [query, setQuery] = useState('');
  const runtime = useRef<Promise<NavigatorRuntime> | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.aiStatus().then(
      ({ enabled }) => !cancelled && setAiEnabled(enabled),
      () => {}, // stays disabled: the clear fallback
    );
    return () => {
      cancelled = true;
      void runtime.current?.then((nav) => nav.destroy());
      runtime.current = null;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    try {
      runtime.current ??= createRuntime(user, aiEnabled).then(
        (nav) => (nav.subscribe(setState), nav),
      );
      const nav = await runtime.current;
      const match = await nav.ask(q);
      if (match.status === 'matched') await nav.startGoal(match);
    } catch (error) {
      logger.error('assistant failed', { error });
    }
  };

  const message =
    state?.status === 'unverified' ? (state.match?.message ?? 'No verified answer.') : state?.error;

  return (
    <form className="assistant" data-tour="assistant" onSubmit={submit}>
      <label htmlFor="ask">Ask Northwind</label>
      <input
        id="ask"
        value={query}
        maxLength={300}
        placeholder="How do I invite someone?"
        onChange={(e) => setQuery(e.target.value)}
      />
      <button type="submit" disabled={state?.status === 'asking'}>
        Ask
      </button>
      <small className="muted">
        {aiEnabled ? 'AI escalation on (server-side key)' : 'AI escalation off'}
      </small>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
