import { WalkLoomUI } from '@walkloom/ui';
import { attachAssistant } from '@walkloom/ui/assistant';
import {
  createNavigator,
  sanitizeDOMContext,
  type IntentsManifest,
  type NavigatorTelemetryEvent,
  type SiteIndex,
} from '@walkloom/ai/assistant';

const PORTAL_SITE_INDEX: SiteIndex = {
  version: 1,
  generatedAt: '2026-12-11T00:00:00.000Z',
  routes: {
    '#home': {
      route: '#home',
      title: 'Online Municipal Services',
      headings: ['Online Municipal Services'],
      snippets: [],
      anchors: [
        {
          selector: '#nav-requirements',
          tag: 'button',
          label: 'Renew Driving License',
          route: '#home',
        },
      ],
    },
    '#requirements': {
      route: '#requirements',
      title: 'Driver License Renewal Requirements',
      headings: ['Required Documents', 'Renewal Fees'],
      snippets: [
        {
          id: 'req-docs',
          route: '#requirements',
          heading: 'Required Documents',
          text: 'Expiring driver license card and proof of residence (recent utility bill or lease).',
          kind: 'requirement',
        },
        {
          id: 'req-fee',
          route: '#requirements',
          heading: 'Renewal Fees',
          text: 'Standard online 4-year renewal fee is $45.',
          kind: 'fee',
        },
      ],
      anchors: [
        {
          selector: '#start-renewal',
          tag: 'button',
          label: 'Continue to Application',
          route: '#requirements',
        },
      ],
    },
    '#application': {
      route: '#application',
      title: 'Online Renewal Application',
      headings: ['Online Renewal Application'],
      snippets: [],
      anchors: [
        {
          selector: '#address-toggle',
          tag: 'summary',
          label: 'Update Mailing Address',
          route: '#application',
        },
        {
          selector: '#address-input',
          tag: 'input',
          label: 'Street Address',
          route: '#application',
        },
        {
          selector: '#submit-renewal',
          tag: 'button',
          label: 'Submit Renewal Application',
          route: '#application',
        },
      ],
    },
  },
};

const PORTAL_INTENTS: IntentsManifest = {
  version: 1,
  intents: [
    {
      id: 'renew-license',
      title: 'Renew Driving License',
      summary: 'Review required documents, $45 fee, and complete your online renewal.',
      phrases: [
        'renew driving license',
        'renew my license',
        'what documents do i need for license renewal',
      ],
      estimatedMinutes: 3,
      startRoute: '#home',
      prerequisites: [
        {
          label: 'Expiring driver license card',
          required: true,
          sourceRoute: '#requirements',
          sourceHeading: 'Required Documents',
        },
        {
          label: 'Proof of residence (utility bill or lease)',
          required: true,
          sourceRoute: '#requirements',
          sourceHeading: 'Required Documents',
        },
        {
          label: 'Payment method for $45 renewal fee',
          required: true,
          sourceRoute: '#requirements',
          sourceHeading: 'Renewal Fees',
        },
      ],
      steps: [
        {
          id: 'open-req',
          route: '#home',
          target: { selector: '#nav-requirements' },
          title: 'Open Driver License Renewal',
          content: 'Select Renew Driving License to check the required documents.',
          action: 'click',
        },
        {
          id: 'confirm-req',
          route: '#requirements',
          target: { selector: '#start-renewal' },
          title: 'Continue once documents are ready',
          content:
            'Verify your license card, utility bill, and $45 payment card, then click Continue.',
          action: 'click',
        },
        {
          id: 'open-accordion',
          route: '#application',
          target: { selector: '#address-toggle' },
          title: 'Expand Mailing Address section',
          content:
            'Click to open the hidden mailing address accordion before entering your street.',
          action: 'click',
        },
        {
          id: 'type-address',
          route: '#application',
          target: { selector: '#address-input' },
          title: 'Enter Street Address',
          content: 'Type your current street address into the revealed input.',
          action: 'input',
        },
        {
          id: 'submit-app',
          route: '#application',
          target: { selector: '#submit-renewal' },
          title: 'Submit Renewal Application',
          content: 'Click Submit Renewal Application to complete the walkthrough.',
          action: 'click',
        },
      ],
    },
    {
      id: 'parking-permit',
      title: 'Residential Parking Permit',
      summary: 'Quick overview of municipal parking zone permits.',
      phrases: ['residential parking permit', 'parking tag'],
      sourceRoute: '#home',
      sourceHeading: 'Online Municipal Services',
      steps: [
        {
          id: 'parking-btn',
          route: '#home',
          target: { selector: '#parking-permit-btn' },
          title: 'Parking Permit Portal',
          content: 'Click here to start a residential parking permit request.',
        },
      ],
    },
  ],
};

function currentHashRoute(): string {
  return location.hash || '#home';
}

function renderRoute(route: string): void {
  const clean = route.startsWith('#') ? route : `#${route.split('#')[1] ?? 'home'}`;
  const views = {
    '#home': document.getElementById('view-home'),
    '#requirements': document.getElementById('view-requirements'),
    '#application': document.getElementById('view-application'),
  } as const;

  for (const [key, el] of Object.entries(views)) {
    el?.classList.toggle('hidden', key !== clean);
  }
  document.querySelectorAll<HTMLAnchorElement>('[data-route-link]').forEach((a) => {
    if (a.dataset.routeLink === clean) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

document.getElementById('nav-requirements')?.addEventListener('click', () => {
  location.hash = '#requirements';
});
document.getElementById('start-renewal')?.addEventListener('click', () => {
  location.hash = '#application';
});
document.getElementById('submit-renewal')?.addEventListener('click', () => {
  document.getElementById('submit-status')?.classList.remove('hidden');
});

window.addEventListener('hashchange', () => renderRoute(currentHashRoute()));
if (!location.hash) location.hash = '#home';
renderRoute(currentHashRoute());

const telemetry: NavigatorTelemetryEvent[] = [];

const navigatorRuntime = createNavigator({
  intents: PORTAL_INTENTS,
  siteIndex: PORTAL_SITE_INDEX,
  persistKey: false,
  router: {
    getCurrentRoute: () => currentHashRoute(),
    navigate: (nextRoute) => {
      const hash = nextRoute.includes('#') ? `#${nextRoute.split('#')[1]}` : nextRoute;
      if (location.hash !== hash) location.hash = hash;
      renderRoute(hash);
    },
    subscribe: (cb) => {
      window.addEventListener('hashchange', cb);
      return () => window.removeEventListener('hashchange', cb);
    },
  },
  engineConfig: {
    behavior: { scrollBehavior: 'none', targetTimeout: 4000 },
  },
  onAttachEngine: async (engine) => {
    const ui = new WalkLoomUI(engine, { pack: 'corporate', trapFocus: false });
    await ui.init();
  },
  onTelemetry: (e) => telemetry.push(e),
});

const launcher = attachAssistant(navigatorRuntime, {
  buttonLabel: 'Guide me',
  heading: 'City Portal Guide',
});

Object.assign(window, {
  __navigator: navigatorRuntime,
  __launcher: launcher,
  __telemetry: telemetry,
  __sanitizePortalDOM: () => sanitizeDOMContext(),
});
