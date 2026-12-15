import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { defineWalkLoomElements } from '../elements';

interface WalkLoomEl extends HTMLElement {
  start(): Promise<void>;
  next(): Promise<void>;
  tour: { getState(): { status: string; currentStepIndex: number } } | null;
}

beforeAll(() => {
  defineWalkLoomElements();
  defineWalkLoomElements(); // idempotent
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('<walk-loom>', () => {
  it('builds a tour from child steps and forwards events', async () => {
    document.body.innerHTML = `
      <button data-tour="a">A</button>
      <walk-loom tour-id="wc">
        <tour-step target="a" title="First">Hello</tour-step>
        <tour-step type="modal" title="Second">Bye</tour-step>
      </walk-loom>`;
    const tour = document.querySelector('walk-loom') as WalkLoomEl;
    const events: string[] = [];
    document.addEventListener('walkloom:step:show', () => events.push('show'));

    await tour.start();
    expect(tour.tour?.getState().currentStepIndex).toBe(0);
    expect(document.querySelector('.walkloom-tooltip__body')?.textContent).toBe('Hello');

    await tour.next();
    expect(document.querySelector('.walkloom-modal__title')?.textContent).toBe('Second');
    expect(events).toEqual(['show', 'show']);
  });

  it('renders UI inside a shadow root when shadow-dom attribute is set', async () => {
    document.body.innerHTML = `
      <walk-loom shadow-dom>
        <tour-step type="modal" title="Shadow">Inside</tour-step>
      </walk-loom>`;
    const tour = document.querySelector('walk-loom') as WalkLoomEl;
    expect(tour.shadowRoot).toBeTruthy();

    await tour.start();
    const container = tour.shadowRoot!.querySelector('div');
    expect(container).toBeTruthy();
    expect(container!.querySelector('.walkloom-modal__title')?.textContent).toBe('Shadow');
    // UI should NOT be on document.body when shadow-dom is used
    expect(document.body.querySelector('.walkloom-modal__title')).toBeNull();
    tour.remove();
  });

  it('tears down when removed from the DOM', async () => {
    document.body.innerHTML = `<walk-loom><tour-step type="modal" title="M"></tour-step></walk-loom>`;
    const tour = document.querySelector('walk-loom') as WalkLoomEl;
    await tour.start();
    tour.remove();
    expect(tour.tour).toBeNull();
  });
});
