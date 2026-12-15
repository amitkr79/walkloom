import { describe, it, expect, vi, afterEach } from 'vitest';
import { WalkLoomEngine } from '../index';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('watching a shown step’s target', () => {
  function setup() {
    const panel = document.createElement('div');
    const target = document.createElement('button');
    target.dataset.tour = 'save';
    panel.append(target);
    const clock = document.createElement('span');
    document.body.append(panel, clock);
    // Every visibility check of the target goes through checkVisibility.
    const checks = vi.fn(() => true);
    target.checkVisibility = checks;
    const engine = new WalkLoomEngine({
      steps: [{ target: 'save', title: 'Save' }],
      // Park the safety-net poll (min 200ms) so these tests observe only
      // mutation-driven work; under CI load the tick loop below outlasts 200ms.
      behavior: { scrollBehavior: 'none', targetRetryInterval: 60_000 },
    });
    return { engine, panel, clock, checks };
  }

  it('does no visibility work for mutations away from the target', async () => {
    const { engine, clock, checks } = setup();
    await engine.start();
    await wait(50);
    checks.mockClear();

    // A ticking clock elsewhere: 30 attribute and text changes across separate macrotasks.
    for (let i = 0; i < 30; i++) {
      clock.className = `tick-${i}`;
      clock.textContent = String(i);
      await wait(5);
    }
    expect(checks).not.toHaveBeenCalled();
    engine.destroy();
  });

  it('still checks within a frame when an ancestor changes', async () => {
    const { engine, panel, checks } = setup();
    await engine.start();
    await wait(50);
    checks.mockClear();

    panel.className = 'collapsed';
    await vi.waitFor(() => expect(checks).toHaveBeenCalled(), { timeout: 100 });
    engine.destroy();
  });
});
