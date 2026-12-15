import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { User } from '../shared/model.ts';
import { api } from './api.ts';
import { App } from './App.tsx';
import { logger } from './observability.ts';
import './styles.css';

function Root() {
  const [session, setSession] = useState<{ user: User | null; users: User[] } | null>(null);
  useEffect(() => {
    api.session().then(setSession, (error) => logger.error('session load failed', { error }));
  }, []);

  if (!session) return <p className="card">Loading…</p>;
  if (!session.user) {
    return (
      <div className="card signin">
        <h1>Sign in (demo)</h1>
        {session.users.map((u) => (
          <button
            key={u.id}
            type="button"
            onClick={() => api.signIn(u.id).then(({ user }) => setSession({ ...session, user }))}
          >
            {u.name}
          </button>
        ))}
      </div>
    );
  }
  return (
    // key: switching user remounts everything, so no tour state crosses accounts.
    <App
      key={session.user.id}
      user={session.user}
      onSignOut={() => void api.signOut().then(() => setSession({ ...session, user: null }))}
    />
  );
}

window.addEventListener('unhandledrejection', (e) =>
  logger.error('unhandled rejection', { error: e.reason }),
);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
