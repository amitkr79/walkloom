import { describe, it, expect, afterEach, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { WalkLoomEngine } from '@walkloom/core';
import {
  WalkLoomPlugin,
  WalkLoomTour,
  TourStep,
  useTour,
  useTourPiniaStore,
  createWalkLoomNuxtPlugin,
} from '../index';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

const behavior = { scrollBehavior: 'none' as const, targetTimeout: 200 };

const Controls = defineComponent({
  setup() {
    return { tour: useTour('demo') };
  },
  render() {
    return h('div', [
      h('span', { 'data-test': 'ready' }, String(this.tour.isReady.value)),
      h('span', { 'data-test': 'status' }, this.tour.state.value.status),
      h('span', { 'data-test': 'index' }, String(this.tour.currentStepIndex.value)),
    ]);
  },
});

function mountApp(show = ref(true)) {
  const App = defineComponent({
    setup: () => ({ show }),
    render() {
      return h('div', [
        h('button', { 'data-tour': 'a' }, 'A'),
        h('button', { 'data-tour': 'b' }, 'B'),
        h(Controls), // before the tour: must cope with "not ready"
        this.show
          ? h(WalkLoomTour, {
              id: 'demo',
              steps: [
                { target: 'a', title: 'One' },
                { target: 'b', title: 'Two' },
              ],
              options: { behavior },
            })
          : null,
      ]);
    },
  });
  return mount(App, { global: { plugins: [WalkLoomPlugin] }, attachTo: document.body });
}

describe('@walkloom/vue', () => {
  it('becomes ready after mount and tracks state', async () => {
    const wrapper = mountApp();
    await flushPromises();
    expect(wrapper.get('[data-test="ready"]').text()).toBe('true');

    const tour = (
      wrapper.findComponent(Controls).vm as unknown as { tour: ReturnType<typeof useTour> }
    ).tour;
    await tour.start();
    await nextTick();
    expect(wrapper.get('[data-test="status"]').text()).toBe('active');
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('One');

    await tour.next();
    await nextTick();
    expect(wrapper.get('[data-test="index"]').text()).toBe('1');
    wrapper.unmount();
  });

  it('destroys the tour when its component unmounts', async () => {
    const show = ref(true);
    const wrapper = mountApp(show);
    await flushPromises();
    const tour = (
      wrapper.findComponent(Controls).vm as unknown as { tour: ReturnType<typeof useTour> }
    ).tour;
    await tour.start();
    show.value = false;
    await flushPromises();
    expect(wrapper.get('[data-test="ready"]').text()).toBe('false');
    await new Promise((r) => setTimeout(r, 300));
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
    wrapper.unmount();
  });

  it('applies v-tour-target', async () => {
    const Comp = defineComponent({
      template: '<button v-tour-target="\'save\'">Save</button>',
    });
    const wrapper = mount(Comp, { global: { plugins: [WalkLoomPlugin] } });
    expect(wrapper.get('button').attributes('data-tour')).toBe('save');
  });

  it('throws a helpful error without the plugin', () => {
    expect(() => mount(Controls)).toThrow(/WalkLoom plugin/);
  });

  it('TourStep slot children define steps', async () => {
    const App = defineComponent({
      setup: () => ({ tour: useTour('slot-demo') }),
      render() {
        return h('div', [
          h('button', { 'data-tour': 'x' }, 'X'),
          h('span', { 'data-test': 'status' }, this.tour.state.value.status),
          h(WalkLoomTour, { id: 'slot-demo', options: { behavior } }, () => [
            h(TourStep, { target: 'x', title: 'From Slot' }),
          ]),
        ]);
      },
    });
    const wrapper = mount(App, {
      global: { plugins: [WalkLoomPlugin] },
      attachTo: document.body,
    });
    await flushPromises();
    const tour = (wrapper.vm as unknown as { tour: ReturnType<typeof useTour> }).tour;
    await tour.start();
    await nextTick();
    expect(wrapper.get('[data-test="status"]').text()).toBe('active');
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('From Slot');
    wrapper.unmount();
  });

  it('container option renders UI into the specified element', async () => {
    const container = document.createElement('div');
    container.id = 'vue-portal';
    document.body.appendChild(container);

    const App = defineComponent({
      setup: () => ({ tour: useTour('portal-demo') }),
      render() {
        return h('div', [
          h('button', { 'data-tour': 'p' }, 'P'),
          h('span', { 'data-test': 'status' }, this.tour.state.value.status),
          h(WalkLoomTour, {
            id: 'portal-demo',
            steps: [{ target: 'p', title: 'Portal' }],
            options: { behavior },
            container,
          }),
        ]);
      },
    });
    const wrapper = mount(App, {
      global: { plugins: [WalkLoomPlugin] },
      attachTo: document.body,
    });
    await flushPromises();
    const tour = (wrapper.vm as unknown as { tour: ReturnType<typeof useTour> }).tour;
    await tour.start();
    await nextTick();
    await flushPromises();
    expect(container.querySelector('.walkloom-tooltip')).not.toBeNull();
    wrapper.unmount();
  });

  it('useTourPiniaStore exposes a store-shaped API', async () => {
    const StoreUser = defineComponent({
      setup() {
        const store = useTourPiniaStore('pinia-demo');
        return { store };
      },
      render() {
        return h('span', { 'data-test': 'pinia-status' }, this.store.status.value);
      },
    });
    const App = defineComponent({
      render() {
        return h('div', [
          h('button', { 'data-tour': 'q' }, 'Q'),
          h(StoreUser),
          h(WalkLoomTour, {
            id: 'pinia-demo',
            steps: [{ target: 'q', title: 'Store' }],
            options: { behavior },
          }),
        ]);
      },
    });
    const wrapper = mount(App, {
      global: { plugins: [WalkLoomPlugin] },
      attachTo: document.body,
    });
    await flushPromises();
    expect(wrapper.get('[data-test="pinia-status"]').text()).toBe('idle');
    const store = (
      wrapper.findComponent(StoreUser).vm as unknown as {
        store: ReturnType<typeof useTourPiniaStore>;
      }
    ).store;
    expect(store.$id).toBe('walkloom:pinia-demo');
    wrapper.unmount();
  });

  it('createWalkLoomNuxtPlugin installs the plugin on the vue app', () => {
    const plugin = createWalkLoomNuxtPlugin();
    let installed = false;
    const fakeNuxtApp = {
      vueApp: {
        use: () => {
          installed = true;
        },
      },
    };
    plugin(fakeNuxtApp as Parameters<typeof plugin>[0]);
    expect(installed).toBe(true);
  });

  describe('trigger', () => {
    function mountTour(trigger: 'first-visit' | 'page-load', autoStartDelay?: number) {
      const App = defineComponent({
        render: () =>
          h('div', [
            h('button', { 'data-tour': 'a' }, 'A'),
            h(WalkLoomTour, {
              id: 'visit',
              trigger,
              autoStartDelay,
              steps: [{ target: 'a', title: 'Welcome' }],
              options: { behavior },
            }),
            h(Probe),
          ]),
      });
      return mount(App, { global: { plugins: [WalkLoomPlugin] }, attachTo: document.body });
    }
    const Probe = defineComponent({
      setup: () => ({ tour: useTour('visit') }),
      render() {
        return h('span', { 'data-test': 'status' }, this.tour.state.value.status);
      },
    });
    const status = (w: ReturnType<typeof mountTour>) => w.get('[data-test="status"]').text();

    afterEach(() => localStorage.clear());

    it('first-visit starts once, then stays closed after it was completed', async () => {
      const first = mountTour('first-visit');
      await vi.waitFor(async () => {
        await flushPromises();
        expect(status(first)).toBe('active');
      });
      await (
        first.findComponent(Probe).vm as unknown as { tour: { complete: () => Promise<void> } }
      ).tour.complete();
      first.unmount();

      const second = mountTour('first-visit');
      await flushPromises();
      await new Promise((r) => setTimeout(r, 30));
      await flushPromises();
      expect(status(second)).toBe('idle');
      second.unmount();
    });

    it('does not start if unmounted before autoStartDelay elapses', async () => {
      const start = vi.spyOn(WalkLoomEngine.prototype, 'start');
      const w = mountTour('page-load', 50);
      await flushPromises();
      w.unmount();
      await new Promise((r) => setTimeout(r, 80));
      expect(start).not.toHaveBeenCalled();
      start.mockRestore();
    });
  });
});
