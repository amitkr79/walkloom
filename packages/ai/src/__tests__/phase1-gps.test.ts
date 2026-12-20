import { describe, expect, it, vi } from 'vitest';
import {
  buildGoalDeepLink,
  createNavigator,
  evaluateIntentAccess,
  IntentRouter,
  parseGoalDeepLink,
  runGoalDeepLink,
  type NavigatorTelemetryEvent,
  type VerifiedIntent,
} from '../assistant';
import {
  buildWebMCPTools,
  registerWebMCPTools,
  type ModelContextLike,
  type WebMCPToolDefinition,
} from '../webmcp';

const INTENTS: VerifiedIntent[] = [
  {
    id: 'renew-license',
    title: 'Renew Driving License',
    summary: 'Complete license renewal with verified documents.',
    phrases: ['renew license', 'driving license renewal'],
    sourceRoute: '/services/license',
    sourceHeading: 'License Renewal Requirements',
    prerequisites: [
      {
        label: 'Address Proof (Aadhaar / Passport)',
        required: true,
        sourceRoute: '/services/license',
        sourceHeading: 'License Renewal Requirements',
      },
    ],
    consequential: true,
    steps: [
      { target: '#open-renewal', title: 'Open Renewal', content: 'Click Renew.' },
      { target: '#submit-renewal', title: 'Submit Form', content: 'Review and submit.' },
    ],
  },
  {
    id: 'approve-invoice',
    title: 'Approve Vendor Invoice',
    summary: 'Approve pending invoices in ERP.',
    phrases: ['approve invoice', 'invoice approval'],
    roles: ['finance_manager', 'admin'],
    requiredPermissions: ['invoice:approve'],
    fallbackIntentId: 'request-approval',
    permissionDeniedMessage:
      'Only Finance Managers can approve invoices. Let us request approval instead.',
    consequential: true,
    steps: [{ target: '#approve-btn', title: 'Approve', content: 'Confirm approval.' }],
  },
  {
    id: 'delete-workspace',
    title: 'Delete Workspace',
    phrases: ['delete workspace'],
    roles: ['owner'],
    steps: [{ target: '#delete-btn', title: 'Delete' }],
  },
  {
    id: 'request-approval',
    title: 'Request Approval from Admin',
    phrases: ['request approval', 'ask finance manager'],
    steps: [{ target: '#request-btn', title: 'Request Approval' }],
  },
];

describe('RBAC permission-aware intents', () => {
  it('evaluates roles (OR) and requiredPermissions (AND) case-insensitively', () => {
    const approve = INTENTS[1]!;
    expect(evaluateIntentAccess(INTENTS[0]!, undefined).allowed).toBe(true);
    expect(evaluateIntentAccess(approve, { roles: ['viewer'], permissions: [] })).toEqual({
      allowed: false,
      missingPermissions: ['invoice:approve'],
      requiredRoles: ['finance_manager', 'admin'],
    });
    expect(
      evaluateIntentAccess(approve, { roles: ['ADMIN'], permissions: ['INVOICE:APPROVE'] }),
    ).toEqual({
      allowed: true,
      missingPermissions: [],
      requiredRoles: [],
    });
  });

  it('redirects blocked intent to fallbackIntentId and preserves blocked metadata', async () => {
    const router = new IntentRouter({
      intents: INTENTS,
      userContext: { roles: ['viewer'], permissions: [] },
    });

    const res = await router.match('how do I approve invoice?');
    expect(res.status).toBe('matched');
    expect(res.intent?.id).toBe('request-approval');
    expect(res.blockedIntentId).toBe('approve-invoice');
    expect(res.missingPermissions).toEqual(['invoice:approve']);
    expect(res.message).toMatch(/Only Finance Managers/);
  });

  it('returns permission-denied status and hides restricted intents without fallback', async () => {
    const events: NavigatorTelemetryEvent[] = [];
    const nav = createNavigator({
      intents: INTENTS,
      userContext: { roles: ['viewer'], permissions: [] },
      onTelemetry: (e) => events.push(e),
      persistKey: false,
    });

    // Suggestions exclude delete-workspace (no fallback), keep open/fallback ones.
    const suggestionIds = nav.routerEngine.getSuggestions(10).map((s) => s.id);
    expect(suggestionIds).not.toContain('delete-workspace');
    expect(suggestionIds).toContain('renew-license');

    const res = await nav.ask('delete workspace');
    expect(res.status).toBe('permission-denied');
    expect(nav.getState().status).toBe('permission-denied');
    expect(events.some((e) => e.type === 'assistant:permission-denied')).toBe(true);
  });
});

describe('shareable deep-link guided recipes', () => {
  it('parses HTTPS URLs, hash routes, bare query strings, and RN deep links', () => {
    expect(
      parseGoalDeepLink(
        'https://portal.gov/services?wl_goal=renew-license&wl_step=1&wl_lang=hi&wl_start=1',
      ),
    ).toEqual({
      goal: 'renew-license',
      step: 1,
      lang: 'hi',
      autoStart: true,
    });

    expect(parseGoalDeepLink('#/dashboard?wl_goal=approve-invoice&wl_step=0')).toEqual({
      goal: 'approve-invoice',
      step: 0,
    });

    expect(parseGoalDeepLink('rahiseva://tour?wl_goal=book-ride&wl_lang=hi')).toEqual({
      goal: 'book-ride',
      lang: 'hi',
    });

    expect(parseGoalDeepLink('https://example.com/home')).toBeNull();
  });

  it('builds shareable deep links preserving existing query & hash fragments', () => {
    expect(
      buildGoalDeepLink('https://app.example.com/billing?tab=open', {
        goal: 'approve-invoice',
        step: 2,
        lang: 'en',
        autoStart: true,
      }),
    ).toBe(
      'https://app.example.com/billing?tab=open&wl_goal=approve-invoice&wl_step=2&wl_lang=en&wl_start=1',
    );

    expect(buildGoalDeepLink('https://app.example.com/#/home', { goal: 'renew-license' })).toBe(
      'https://app.example.com/#/home?wl_goal=renew-license',
    );
  });

  it('runs a deep link directly on NavigatorRuntime into preparing state', async () => {
    const nav = createNavigator({
      intents: INTENTS,
      persistKey: false,
    });

    const outcome = await runGoalDeepLink(
      nav,
      'https://portal.gov/?wl_goal=renew-license&wl_step=1',
    );
    expect(outcome?.params.goal).toBe('renew-license');
    expect(outcome?.result.status).toBe('matched');
    expect(nav.getState().status).toBe('preparing');
    expect(nav.getState().currentStepIndex).toBe(1);
  });
});

describe('@walkloom/ai/webmcp bridge', () => {
  it('returns supported: false cleanly when modelContext is absent', () => {
    const handle = registerWebMCPTools({ intents: INTENTS, modelContext: null });
    expect(handle.supported).toBe(false);
    expect(handle.registeredTools).toEqual([]);
    expect(handle.tools.length).toBeGreaterThanOrEqual(2);
    expect(() => handle.unregister()).not.toThrow();
  });

  it('registers, executes, RBAC-filters, and unregisters WebMCP tools', async () => {
    const registered = new Map<string, WebMCPToolDefinition>();
    const unregisterTool = vi.fn((name: string) => {
      registered.delete(name);
    });
    const modelContext: ModelContextLike = {
      registerTool(tool) {
        registered.set(tool.name, tool);
      },
      unregisterTool,
    };

    const nav = createNavigator({
      intents: INTENTS,
      userContext: { roles: ['viewer'], permissions: [] },
      persistKey: false,
    });

    const handle = registerWebMCPTools({
      navigator: nav,
      userContext: { roles: ['viewer'], permissions: [] },
      modelContext,
    });

    expect(handle.supported).toBe(true);
    expect(handle.registeredTools).toEqual([
      'walkloom_list_guides',
      'walkloom_get_requirements',
      'walkloom_start_guide',
    ]);

    const listTool = registered.get('walkloom_list_guides')!;
    expect(listTool.annotations?.readOnlyHint).toBe(true);
    const listRes = (await listTool.execute({ query: '' })) as {
      guides: Array<{ id: string; accessible: boolean; fallbackIntentId: string | null }>;
    };
    const ids = listRes.guides.map((g) => g.id);
    expect(ids).toContain('renew-license');
    expect(ids).not.toContain('delete-workspace');
    expect(listRes.guides.find((g) => g.id === 'approve-invoice')).toMatchObject({
      accessible: false,
      fallbackIntentId: 'request-approval',
    });

    const reqTool = registered.get('walkloom_get_requirements')!;
    const reqOk = (await reqTool.execute({ guideId: 'renew-license' })) as {
      status: string;
      prerequisites: Array<{ label: string }>;
    };
    expect(reqOk.status).toBe('ok');
    expect(reqOk.prerequisites[0]?.label).toMatch(/Address Proof/);

    const reqDenied = (await reqTool.execute({ guideId: 'approve-invoice' })) as {
      status: string;
      fallbackIntentId: string;
    };
    expect(reqDenied.status).toBe('permission-denied');
    expect(reqDenied.fallbackIntentId).toBe('request-approval');

    const startTool = registered.get('walkloom_start_guide')!;
    expect(startTool.annotations?.readOnlyHint).toBe(false);
    expect(startTool.annotations?.consequentialHint).toBe(true);
    const startRes = (await startTool.execute({ guideId: 'renew-license' })) as {
      status: string;
      stepCount: number;
    };
    expect(startRes).toMatchObject({ status: 'matched', stepCount: 2 });
    expect(nav.getState().status).toBe('preparing');

    handle.unregister();
    expect(unregisterTool).toHaveBeenCalledTimes(3);
    expect(registered.size).toBe(0);
  });

  it('builds standalone tools even without NavigatorRuntime', async () => {
    const tools = buildWebMCPTools({ intents: INTENTS, prefix: 'gov' });
    expect(tools.map((t) => t.name)).toEqual(['gov_list_guides', 'gov_get_requirements']);
  });
});
