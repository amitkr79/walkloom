import { describe, it, expect, afterEach } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { ProgressIndicator } from '../components/progress';
import { WalkLoomUI } from '../renderer';
import { loadPack } from '../packs/load';
import { commercePack, gamingPack, trailerPack } from '../packs';

const cleanups: Array<() => void> = [];

function addButton(id: string): HTMLElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
});

describe('§5.2 Commerce, Trailer, and Gaming experience packs', () => {
  it('loads all three new packs dynamically on demand via loadPack()', async () => {
    expect((await loadPack('commerce')).name).toBe('commerce');
    expect((await loadPack('trailer')).name).toBe('trailer');
    expect((await loadPack('gaming')).name).toBe('gaming');
  });

  it('renders stories segmented progress and supports left/right edge tapNavigation on Commerce pack', async () => {
    const p = new ProgressIndicator({ style: 'stories' });
    p.update(1, 3);
    expect(p.element.querySelectorAll('.walkloom-progress-stories__segment')).toHaveLength(3);
    expect(
      p.element.querySelectorAll('.walkloom-progress-stories__segment--completed'),
    ).toHaveLength(1);
    expect(p.element.querySelectorAll('.walkloom-progress-stories__segment--current')).toHaveLength(
      1,
    );

    addButton('a');
    addButton('b');
    const engine = new WalkLoomEngine({
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { target: 'a', title: 'Deal 1' },
        { target: 'b', title: 'Deal 2' },
      ],
    });
    const ui = new WalkLoomUI(engine, { pack: commercePack });
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });
    await ui.init();
    await engine.start();

    const card = document.querySelector<HTMLElement>('.walkloom-commerce__card')!;
    expect(card).toBeTruthy();
    expect(card.querySelector('.walkloom-progress-stories')).toBeTruthy();

    // Mock rect 0..200 so clicking at clientX=180 hits the right tap edge -> next()
    Object.defineProperty(card, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, width: 200, top: 0, height: 100, right: 200, bottom: 100 }),
    });
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 180 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.getState().currentStepIndex).toBe(1);
    expect(
      document
        .querySelector('.walkloom-commerce__card:not([inert])')
        ?.getAttribute('data-last-step'),
    ).toBe('true');

    // Clicking left edge goes back
    const card2 = document.querySelector<HTMLElement>('.walkloom-commerce__card:not([inert])')!;
    Object.defineProperty(card2, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, width: 200, top: 0, height: 100, right: 200, bottom: 100 }),
    });
    card2.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 15 }));
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('configures reduced-motion variants, XP bar labels, and HUD CSS on Gaming & Trailer packs', async () => {
    expect(commercePack.reducedMotion?.camera?.pushIn).toBe(0);
    expect(trailerPack.reducedMotion?.camera?.pushIn).toBe(0);
    expect(gamingPack.reducedMotion?.camera?.pushIn).toBe(0);
    expect(gamingPack.sound?.enabled).toBe(false);
    expect(gamingPack.frame?.progressLabel?.(2, 4)).toBe('QUEST 2/4 · 50 XP');

    addButton('quest');
    const engine = new WalkLoomEngine({
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [{ target: 'quest', title: 'Complete Quest' }],
    });
    const ui = new WalkLoomUI(engine, { pack: gamingPack });
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });
    await ui.init();
    await engine.start();

    const hud = document.querySelector('.walkloom-gaming__hud')!;
    expect(hud).toBeTruthy();
    expect(hud.getAttribute('data-last-step')).toBe('true');
    expect(trailerPack.frame?.progressLabel?.(1, 3)).toBe("WHAT'S NEW · 1/3");
  });
});
