/**
 * `@walkloom/ai/webmcp` — W3C / Chrome WebMCP bridge for WalkLoom.
 *
 * Exposes verified WalkLoom guided workflows as structured client-side tools
 * via `document.modelContext` (falling back to early `navigator.modelContext`
 * implementations) so browser AI agents can discover guides, read cited
 * prerequisites, and launch human-in-the-loop walkthroughs without brittle
 * DOM guessing or duplicated code.
 *
 * Works with zero dependencies and cleans up cleanly on unmount via
 * `unregister()`.
 */
import { evaluateIntentAccess } from '../assistant/access';
import type {
  NavigatorMatchResult,
  NavigatorUserContext,
  VerifiedIntent,
} from '../assistant/types';

export interface WebMCPToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
}

export interface WebMCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebMCPToolAnnotations;
  execute(input: Record<string, unknown>): Promise<unknown> | unknown;
}

export interface ModelContextLike {
  registerTool(tool: WebMCPToolDefinition): void | { unregister?: () => void };
  unregisterTool?(name: string): void;
}

export interface WebMCPNavigatorLike {
  readonly routerEngine?: {
    getAccessibleIntents?(): VerifiedIntent[];
    getIntentById?(id: string): VerifiedIntent | undefined;
    resolveIntent?(id: string, query?: string): NavigatorMatchResult;
  };
  startIntentById(
    intentId: string,
    options?: { fromStep?: number; autoStart?: boolean },
  ): Promise<NavigatorMatchResult>;
}

export interface WebMCPBridgeOptions {
  /** Verified intents list (used directly when `navigator` is not supplied). */
  intents?: readonly VerifiedIntent[];
  /** Optional `NavigatorRuntime` instance so `start_guide` launches live UI. */
  navigator?: WebMCPNavigatorLike;
  /** Optional user RBAC context (or getter) for filtering exposed tools & checks. */
  userContext?: NavigatorUserContext | (() => NavigatorUserContext | undefined);
  /** Prefix for registered tool names. Default `'walkloom'`. */
  prefix?: string;
  /** Explicit `document.modelContext` / `navigator.modelContext` host override (for testing/polyfills). */
  modelContext?: ModelContextLike | null;
  /** Include `walkloom_start_guide` (non-read-only UI navigation tool). Default `true`. */
  allowStartGuide?: boolean;
}

export interface WebMCPBridgeHandle {
  /** Whether a compatible `modelContext` API was found and tools were registered. */
  supported: boolean;
  /** Names of tools registered (or built). */
  registeredTools: string[];
  /** Built tool definitions (useful for custom MCP servers or agent runtimes). */
  tools: WebMCPToolDefinition[];
  /** Removes every registered tool from `modelContext`. */
  unregister(): void;
}

/** Detects `document.modelContext` (current W3C draft) or `navigator.modelContext`. */
export function detectModelContext(): ModelContextLike | null {
  if (typeof document !== 'undefined') {
    const docCtx = (document as unknown as { modelContext?: ModelContextLike }).modelContext;
    if (docCtx && typeof docCtx.registerTool === 'function') return docCtx;
  }
  if (typeof navigator !== 'undefined') {
    const navCtx = (navigator as unknown as { modelContext?: ModelContextLike }).modelContext;
    if (navCtx && typeof navCtx.registerTool === 'function') return navCtx;
  }
  return null;
}

function readUserContext(
  ctx: WebMCPBridgeOptions['userContext'],
): NavigatorUserContext | undefined {
  return typeof ctx === 'function' ? ctx() : ctx;
}

/**
 * Builds structured WebMCP tool definitions from WalkLoom verified intents.
 * Can be used directly with `registerWebMCPTools()` or passed to any custom
 * MCP/agent runtime.
 */
export function buildWebMCPTools(options: WebMCPBridgeOptions): WebMCPToolDefinition[] {
  const prefix = (options.prefix ?? 'walkloom').replace(/[^a-zA-Z0-9_]/g, '_');
  const allowStart = options.allowStartGuide ?? true;

  const listAll = (): VerifiedIntent[] => {
    if (options.intents) return [...options.intents];
    return options.navigator?.routerEngine?.getAccessibleIntents?.() ?? [];
  };

  const findById = (id: string): VerifiedIntent | undefined => {
    if (options.intents) return options.intents.find((i) => i.id === id);
    return options.navigator?.routerEngine?.getIntentById?.(id);
  };

  const listTool: WebMCPToolDefinition = {
    name: `${prefix}_list_guides`,
    description:
      'List verified step-by-step interactive guides available to the current user on this app.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional keyword filter to narrow available guides.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, consequentialHint: false },
    execute(input) {
      const q = typeof input['query'] === 'string' ? input['query'].trim().toLowerCase() : '';
      const user = readUserContext(options.userContext);
      const guides = listAll()
        .map((intent) => {
          const access = evaluateIntentAccess(intent, user);
          return { intent, access };
        })
        .filter(({ intent, access }) => {
          if (!access.allowed && !intent.fallbackIntentId) return false;
          if (!q) return true;
          const hay =
            `${intent.id} ${intent.title} ${intent.summary ?? ''} ${intent.phrases.join(' ')}`.toLowerCase();
          return hay.includes(q);
        })
        .map(({ intent, access }) => ({
          id: intent.id,
          title: intent.title,
          summary: intent.summary ?? null,
          stepCount: intent.steps.length,
          prerequisiteCount: intent.prerequisites?.length ?? 0,
          estimatedMinutes: intent.estimatedMinutes ?? null,
          consequential: Boolean(intent.consequential),
          accessible: access.allowed,
          fallbackIntentId: access.allowed ? null : (intent.fallbackIntentId ?? null),
        }));

      return { guides };
    },
  };

  const reqTool: WebMCPToolDefinition = {
    name: `${prefix}_get_requirements`,
    description:
      'Return the verified prerequisite checklist and official source citations for a guide ID before starting.',
    inputSchema: {
      type: 'object',
      properties: {
        guideId: { type: 'string', description: 'ID returned by list_guides.' },
      },
      required: ['guideId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, consequentialHint: false },
    execute(input) {
      const guideId = typeof input['guideId'] === 'string' ? input['guideId'].trim() : '';
      const intent = guideId ? findById(guideId) : undefined;
      if (!intent) {
        return { found: false, message: `No verified guide found for id "${guideId}".` };
      }

      const access = evaluateIntentAccess(intent, readUserContext(options.userContext));
      if (!access.allowed) {
        return {
          found: true,
          status: 'permission-denied',
          guideId: intent.id,
          title: intent.title,
          missingPermissions: access.missingPermissions,
          requiredRoles: access.requiredRoles,
          fallbackIntentId: intent.fallbackIntentId ?? null,
          message:
            intent.permissionDeniedMessage ??
            'Current user does not have permission for this guide.',
        };
      }

      return {
        found: true,
        status: 'ok',
        guideId: intent.id,
        title: intent.title,
        summary: intent.summary ?? null,
        prerequisites: intent.prerequisites ?? [],
        consequential: Boolean(intent.consequential),
        citations:
          intent.sourceRoute && intent.sourceHeading
            ? [{ sourceRoute: intent.sourceRoute, sourceHeading: intent.sourceHeading }]
            : [],
      };
    },
  };

  const tools: WebMCPToolDefinition[] = [listTool, reqTool];

  if (allowStart && options.navigator) {
    const nav = options.navigator;
    const anyConsequential = listAll().some((i) => i.consequential);

    tools.push({
      name: `${prefix}_start_guide`,
      description:
        'Open a human-in-the-loop guided walkthrough (shows verified checklist first unless autoStart is true; never silently submits forms).',
      inputSchema: {
        type: 'object',
        properties: {
          guideId: { type: 'string', description: 'ID of the verified guide to launch.' },
          fromStep: { type: 'number', description: 'Optional 0-based starting step index.' },
          autoStart: {
            type: 'boolean',
            description:
              'If true, begins highlighting immediately instead of showing Step-0 checklist first.',
          },
        },
        required: ['guideId'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, consequentialHint: anyConsequential },
      async execute(input) {
        const guideId = typeof input['guideId'] === 'string' ? input['guideId'].trim() : '';
        const fromStep =
          typeof input['fromStep'] === 'number' && input['fromStep'] >= 0
            ? Math.floor(input['fromStep'])
            : undefined;
        const autoStart = input['autoStart'] === true;

        const result = await nav.startIntentById(guideId, { fromStep, autoStart });
        return {
          status: result.status,
          title: result.title,
          stepCount: result.steps.length,
          blockedIntentId: result.blockedIntentId ?? null,
          missingPermissions: result.missingPermissions ?? [],
          requiredRoles: result.requiredRoles ?? [],
          message: result.message ?? null,
        };
      },
    });
  }

  return tools;
}

/**
 * Registers WalkLoom's WebMCP tools on `document.modelContext` (or
 * `navigator.modelContext`). Safely no-ops with `{ supported: false }` on
 * browsers without WebMCP support.
 */
export function registerWebMCPTools(options: WebMCPBridgeOptions): WebMCPBridgeHandle {
  const tools = buildWebMCPTools(options);
  const ctx = options.modelContext === undefined ? detectModelContext() : options.modelContext;

  if (!ctx) {
    return {
      supported: false,
      registeredTools: [],
      tools,
      unregister: () => {},
    };
  }

  const disposers: Array<() => void> = [];
  const registeredTools: string[] = [];

  for (const tool of tools) {
    const handle = ctx.registerTool(tool);
    registeredTools.push(tool.name);
    if (handle && typeof handle.unregister === 'function') {
      disposers.push(() => handle.unregister?.());
    } else if (typeof ctx.unregisterTool === 'function') {
      disposers.push(() => ctx.unregisterTool?.(tool.name));
    }
  }

  return {
    supported: true,
    registeredTools,
    tools,
    unregister() {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose();
        } catch {
          // Ignore teardown errors if browser cleared modelContext early.
        }
      }
    },
  };
}
