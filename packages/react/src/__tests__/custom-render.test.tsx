import { describe, it, expect, afterEach } from 'vitest';
import { createContext, useContext } from 'react';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import type { StepRenderContext } from '@walkloom/core';
import { WalkLoomProvider, Tour, Step, useTour } from '../index';

/**
 * Bring-your-own-component in React. The point of using a portal rather than a
 * detached root is that the step's content stays inside the host's React tree,
 * so context, theming and hooks keep working.
 */

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

const behavior = { scrollBehavior: 'none' as const, targetTimeout: 200 };

const ThemeContext = createContext('unset');

function Starter() {
  const tour = useTour('demo');
  return (
    <button disabled={!tour.isReady} onClick={() => void tour.start()}>
      start
    </button>
  );
}

function Target({ id = 'box' }: { id?: string }) {
  return (
    <button data-tour={id} type="button">
      target
    </button>
  );
}

async function start() {
  const button = (await screen.findByText('start')) as HTMLButtonElement;
  // The engine is created after mount, so the control stays disabled briefly.
  await waitFor(() => expect(button.disabled).toBe(false));
  await act(async () => {
    button.click();
  });
}

describe('<Step> render function', () => {
  it('renders the host component instead of the built-in tooltip', async () => {
    render(
      <WalkLoomProvider>
        <Target />
        <Tour id="demo" behavior={behavior}>
          <Step target="box" title="Mine">
            {(ctx: StepRenderContext) => (
              <div data-testid="card">
                custom step {ctx.index + 1} of {ctx.total}
              </div>
            )}
          </Step>
        </Tour>
        <Starter />
      </WalkLoomProvider>,
    );

    await start();
    expect((await screen.findByTestId('card')).textContent).toBe('custom step 1 of 1');
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
    // It really is inside WalkLoom's positioned container.
    expect(screen.getByTestId('card').closest('[data-walkloom-custom]')).not.toBeNull();
  });

  it('keeps the content inside the host React tree, so context works', async () => {
    function Consumer() {
      // A detached createRoot would read the default value here instead.
      return <span data-testid="themed">{useContext(ThemeContext)}</span>;
    }

    render(
      <ThemeContext.Provider value="midnight">
        <WalkLoomProvider>
          <Target />
          <Tour id="demo" behavior={behavior}>
            <Step target="box">{() => <Consumer />}</Step>
          </Tour>
          <Starter />
        </WalkLoomProvider>
      </ThemeContext.Provider>,
    );

    await start();
    expect((await screen.findByTestId('themed')).textContent).toBe('midnight');
  });

  it('drives the tour from the render context', async () => {
    render(
      <WalkLoomProvider>
        <Target />
        <Target id="second" />
        <Tour id="demo" behavior={behavior}>
          <Step target="box">
            {(ctx: StepRenderContext) => (
              <button data-testid="go" onClick={ctx.next}>
                next
              </button>
            )}
          </Step>
          <Step target="second">{() => <div data-testid="pane-two">two</div>}</Step>
        </Tour>
        <Starter />
      </WalkLoomProvider>,
    );

    await start();
    const go = await screen.findByTestId('go');
    await act(async () => {
      go.click();
    });
    expect(await screen.findByTestId('pane-two')).not.toBeNull();
    expect(screen.queryByTestId('go')).toBeNull();
  });

  it('unmounts the portal when the tour ends', async () => {
    render(
      <WalkLoomProvider>
        <Target />
        <Tour id="demo" behavior={behavior}>
          <Step target="box">
            {(ctx: StepRenderContext) => (
              <button data-testid="done" onClick={ctx.close}>
                close
              </button>
            )}
          </Step>
        </Tour>
        <Starter />
      </WalkLoomProvider>,
    );

    await start();
    const done = await screen.findByTestId('done');
    await act(async () => {
      done.click();
    });
    await waitFor(() => expect(screen.queryByTestId('done')).toBeNull());
    expect(document.querySelector('[data-walkloom-custom]')).toBeNull();
  });

  it('still treats string children as the step body', async () => {
    render(
      <WalkLoomProvider>
        <Target />
        <Tour id="demo" behavior={behavior}>
          <Step target="box" title="Plain">
            just text
          </Step>
        </Tour>
        <Starter />
      </WalkLoomProvider>,
    );

    await start();
    // The built-in tooltip renders, with the string as its body.
    await waitFor(() => expect(document.querySelector('.walkloom-tooltip')).not.toBeNull());
    expect(document.querySelector('.walkloom-tooltip__body')?.textContent).toBe('just text');
  });
});
