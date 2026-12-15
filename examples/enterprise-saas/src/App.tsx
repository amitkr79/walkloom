import { useEffect, useMemo, useState } from 'react';
import { WalkLoomProvider, type WalkLoomUIConfig } from '@walkloom/react';
import type { User } from '../shared/model.ts';
import { identify, reporter } from './analytics.ts';
import { Assistant } from './assistant.tsx';
import { cspNonce } from './csp.ts';
import { openBuilder } from './devtools.ts';
import { TourMenu, Tours, useBillingRescue, useTourContent } from './tours.tsx';

const PROJECTS = [
  { name: 'Website relaunch', owner: 'Ada', status: 'Active' },
  { name: 'Q3 planning', owner: 'Bob', status: 'Draft' },
  { name: 'SOC 2 audit', owner: 'Cy', status: 'Active' },
];

interface Props {
  user: User;
  onSignOut: () => void;
}

export function App(props: Props) {
  // Stable object: <Tour> rebuilds its UI when this config changes.
  // The nonce lets WalkLoom's injected <style> tags pass the strict CSP.
  const ui = useMemo<WalkLoomUIConfig>(() => ({ theme: 'auto', nonce: cspNonce }), []);
  return (
    <WalkLoomProvider ui={ui}>
      <Workspace {...props} />
    </WalkLoomProvider>
  );
}

function Workspace({ user, onSignOut }: Props) {
  const docs = useTourContent(user);
  const isAdmin = user.role === 'admin';
  useEffect(() => identify(user), [user]);
  useBillingRescue(isAdmin);

  return (
    <>
      <Tours user={user} docs={docs} />
      <div className="shell">
        <nav className="sidebar" data-tour="nav" aria-label="Main">
          <strong>Northwind</strong>
          <a href="#projects" data-tour="nav-projects">
            Projects
          </a>
          {isAdmin && (
            <a href="#billing" data-tour="nav-billing">
              Billing
            </a>
          )}
          <a href="#settings" data-tour="nav-settings">
            Settings
          </a>
        </nav>

        <main>
          <header className="topbar">
            <span>
              {user.name} · tenant <code>{user.tenantId}</code> · {user.plan}
            </span>
            <TourMenu docs={docs} />
            {import.meta.env.DEV && (
              <button type="button" onClick={() => void openBuilder()}>
                Tour builder (dev)
              </button>
            )}
            <button type="button" onClick={onSignOut}>
              Switch user
            </button>
          </header>

          <section id="projects" className="card">
            <div className="row">
              <h2>Projects</h2>
              <button type="button" data-tour="new-project">
                New project
              </button>
            </div>
            <table data-tour="projects-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Owner</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {PROJECTS.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td>{p.owner}</td>
                    <td>{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {isAdmin && (
            <section id="billing" className="card">
              <h2>Billing</h2>
              <p data-tour="billing-plan">
                Plan: <b>{user.plan}</b> · 25 seats
              </p>
              <ul data-tour="billing-invoices">
                <li>Invoice #1042 (PDF)</li>
                <li>Invoice #1041 (PDF)</li>
              </ul>
            </section>
          )}

          <section id="settings" className="card">
            <h2>Settings</h2>
            {isAdmin && user.plan === 'enterprise' && (
              <p data-tour="settings-sso">Single sign-on: not connected</p>
            )}
            <p data-tour="settings-members">
              Members: 12 · {isAdmin ? 'Invite people' : 'Ask an admin to invite people'}
            </p>
          </section>

          <Assistant user={user} />
        </main>
      </div>
      <ConsentBanner />
    </>
  );
}

/** Nothing is collected until the user answers; the choice can be changed any time. */
function ConsentBanner() {
  const [consent, setConsent] = useState(() => reporter.getConsent());
  const decide = (granted: boolean) => {
    reporter.setConsent(granted);
    setConsent(reporter.getConsent());
  };
  if (consent.updatedAt !== null) {
    return (
      <footer className="consent muted">
        Product analytics: {consent.granted ? 'on' : 'off'}{' '}
        <button type="button" onClick={() => decide(!consent.granted)}>
          {consent.granted ? 'Turn off' : 'Turn on'}
        </button>{' '}
        <button type="button" onClick={() => void reporter.forget()}>
          Delete my tour data
        </button>
      </footer>
    );
  }
  return (
    <aside className="consent" role="dialog" aria-label="Analytics consent">
      May we collect anonymous product-tour analytics to improve onboarding?
      <button type="button" onClick={() => decide(true)}>
        Allow
      </button>
      <button type="button" onClick={() => decide(false)}>
        Decline
      </button>
    </aside>
  );
}
