import { describe, it, expect, afterEach, vi } from 'vitest';
import { StrictMode, useState, createRef } from 'react';
import { render, screen, act, cleanup, waitFor } from '@testing-library/react';
import { WalkLoomProvider, Tour, Step, useTour, useTourEvent, Hotspot, withTour } from '../index';
import type { TourRef, WithTourProps } from '../index';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

const behavior = { scrollBehavior: 'none' as const, targetTimeout: 200 };

function Controls({ id = 'demo' }: { id?: string }) {
  const tour = useTour(id);
  return (
    <div>
      <span data-testid="ready">{String(tour.isReady)}</span>
      <span data-testid="status">{tour.state.status}</span>
      <span data-testid="index">{tour.currentStepIndex}</span>
      <button onClick={() => void tour.start()}>start</button>
      <button onClick={() => void tour.next()}>next</button>
    </div>
  );
}

function App({ strict = false }: { strict?: boolean }) {
  const tree = (
    <WalkLoomProvider>
      <button data-tour="first">First</button>
      <button data-tour="second">Second</button>
      {/* Controls render before <Tour>: hooks must cope with a not-yet-registered tour. */}
      <Controls />
      <Tour id="demo" behavior={behavior}>
        <Step target="first" title="One">
          Hello
        </Step>
        <Step target="second" title="Two" />
      </Tour>
    </WalkLoomProvider>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

describe('@walkloom/react', () => {
  it('becomes ready after mount and drives the default UI', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));

    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('active'));
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('One');

    await act(() => screen.getByText('next').click());
    await waitFor(() => expect(screen.getByTestId('index').textContent).toBe('1'));
  });

  it('survives StrictMode double-mounting', async () => {
    render(<App strict />);
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('active'));
    // Exactly one live tooltip: the discarded StrictMode engine left nothing behind.
    expect(document.querySelectorAll('.walkloom-tooltip')).toHaveLength(1);
  });

  it('does not reset a running tour on unrelated re-renders', async () => {
    function Rerendering() {
      const [n, setN] = useState(0);
      return (
        <WalkLoomProvider>
          <button data-tour="first">First</button>
          <button onClick={() => setN(n + 1)}>bump {n}</button>
          <Controls />
          <Tour id="demo" behavior={behavior} steps={[{ target: 'first', title: 'Inline' }]} />
        </WalkLoomProvider>
      );
    }
    render(<Rerendering />);
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('active'));
    await act(() => screen.getByText(/bump/).click());
    expect(screen.getByTestId('status').textContent).toBe('active');
  });

  it('cleans up the engine and UI on unmount', async () => {
    const { unmount } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(document.querySelector('.walkloom-tooltip')).not.toBeNull());
    unmount();
    await new Promise((r) => setTimeout(r, 300));
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
  });

  it('auto-starts first-visit tours once and not after dismissal', async () => {
    const tree = () => (
      <WalkLoomProvider>
        <Controls id="fv" />
        <Tour
          id="fv"
          trigger="first-visit"
          behavior={behavior}
          steps={[{ type: 'modal', title: 'Hi' }]}
        />
      </WalkLoomProvider>
    );
    const first = render(tree());
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('active'));
    await act(() => document.querySelector<HTMLButtonElement>('.walkloom-modal__close')!.click());
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('skipped'));
    first.unmount();

    render(tree());
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('status').textContent).toBe('idle');
  });

  it('delivers events to the latest handler', async () => {
    const calls: string[] = [];
    function Listener({ label }: { label: string }) {
      useTourEvent('demo', 'step:show', () => calls.push(label));
      return null;
    }
    function Host() {
      const [label, setLabel] = useState('a');
      return (
        <WalkLoomProvider>
          <button data-tour="first">First</button>
          <Listener label={label} />
          <Controls />
          <button onClick={() => setLabel('b')}>relabel</button>
          <Tour id="demo" behavior={behavior} steps={[{ target: 'first' }]} />
        </WalkLoomProvider>
      );
    }
    render(<Host />);
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await act(() => screen.getByText('relabel').click());
    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(calls).toEqual(['b']));
  });

  it('mounts a hotspot once its target appears', async () => {
    const onClick = vi.fn();
    function Late() {
      const [show, setShow] = useState(false);
      return (
        <WalkLoomProvider>
          <button onClick={() => setShow(true)}>reveal</button>
          {show && <button data-tour="late">Late</button>}
          <Hotspot id="h" target="late" title="New!" onClick={onClick} />
        </WalkLoomProvider>
      );
    }
    render(<Late />);
    expect(document.querySelector('.walkloom-beacon')).toBeNull();
    await act(() => screen.getByText('reveal').click());
    await waitFor(() => expect(document.querySelector('.walkloom-beacon')).not.toBeNull());
    await act(() => document.querySelector<HTMLButtonElement>('.walkloom-beacon')!.click());
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('throws a helpful error outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Controls />)).toThrow(/WalkLoomProvider/);
    spy.mockRestore();
  });

  it('withTour() injects the tour prop', async () => {
    function Inner({ tour, label }: WithTourProps & { label: string }) {
      return (
        <div>
          <span data-testid="hoc-status">{tour.state.status}</span>
          <span data-testid="hoc-label">{label}</span>
        </div>
      );
    }
    const Wrapped = withTour(Inner, 'demo');

    render(
      <WalkLoomProvider>
        <button data-tour="first">First</button>
        <Tour id="demo" behavior={behavior} steps={[{ target: 'first', title: 'One' }]} />
        <Wrapped label="test" />
      </WalkLoomProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('hoc-label').textContent).toBe('test'));
    expect(screen.getByTestId('hoc-status').textContent).toBe('idle');
  });

  it('Tour ref exposes the engine', async () => {
    const ref = createRef<TourRef>();
    render(
      <WalkLoomProvider>
        <button data-tour="first">First</button>
        <Tour ref={ref} id="demo" behavior={behavior} steps={[{ target: 'first' }]} />
        <Controls />
      </WalkLoomProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    expect(ref.current?.getEngine()).toBeDefined();
    expect(ref.current!.getEngine()!.getState().status).toBe('idle');
  });

  it('portalContainer renders UI into the specified element', async () => {
    const container = document.createElement('div');
    container.id = 'custom-portal';
    document.body.appendChild(container);

    render(
      <WalkLoomProvider>
        <button data-tour="first">First</button>
        <Controls />
        <Tour
          id="demo"
          behavior={behavior}
          steps={[{ target: 'first', title: 'Portal' }]}
          portalContainer={container}
        />
      </WalkLoomProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('ready').textContent).toBe('true'));
    await act(() => screen.getByText('start').click());
    await waitFor(() => expect(container.querySelector('.walkloom-tooltip')).not.toBeNull());
  });
});
