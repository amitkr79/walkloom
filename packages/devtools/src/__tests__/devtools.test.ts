import { describe, it, expect, afterEach } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomDevTools } from '../index';

afterEach(() => {
  document.body.innerHTML = '';
});

function engine() {
  document.body.innerHTML = '<div data-tour="a"></div>';
  return new WalkLoomEngine({
    id: 'dt',
    headless: true,
    steps: [{ target: 'a' }],
    behavior: { scrollBehavior: 'none' },
  });
}

describe('WalkLoomDevTools', () => {
  it('logs events, snapshots state and exposes a global', async () => {
    const devtools = new WalkLoomDevTools({ enabled: true, logToConsole: false });
    const e = engine();
    devtools.attach(e);
    await e.start();
    expect(devtools.getEventLog().map((l) => l.event)).toContain('tour:start');
    expect(devtools.inspectTour('dt')?.state.status).toBe('active');
    expect((globalThis as Record<string, unknown>).__WALKLOOM__).toBeDefined();
    devtools.destroy();
    expect((globalThis as Record<string, unknown>).__WALKLOOM__).toBeUndefined();
    e.destroy();
  });

  it('stops logging after detach and does not double-log on re-attach', async () => {
    const devtools = new WalkLoomDevTools({
      enabled: true,
      logToConsole: false,
      exposeGlobal: false,
    });
    const e = engine();
    devtools.attach(e);
    devtools.attach(e);
    await e.start();
    expect(devtools.getEventLog().filter((l) => l.event === 'tour:start')).toHaveLength(1);

    devtools.detach('dt');
    devtools.clearLogs();
    await e.next();
    expect(devtools.getEventLog()).toHaveLength(0);
    e.destroy();
  });
});
