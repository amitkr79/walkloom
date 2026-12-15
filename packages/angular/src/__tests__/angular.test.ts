import { describe, it, expect, afterEach } from 'vitest';
import {
  createEnvironmentInjector,
  Injector,
  PLATFORM_ID,
  type EnvironmentInjector,
} from '@angular/core';
import { firstValueFrom, take, toArray } from 'rxjs';
import { WalkLoomService, provideWalkLoom, setTourTarget, clearTourTarget } from '../index';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

const behavior = { scrollBehavior: 'none' as const, targetTimeout: 200 };

function createInjector(platform: 'browser' | 'server') {
  return createEnvironmentInjector(
    [{ provide: PLATFORM_ID, useValue: platform }, provideWalkLoom()],
    Injector.NULL as EnvironmentInjector,
  );
}

describe('@walkloom/angular', () => {
  it('exposes tour state as a signal and renders the UI', async () => {
    document.body.innerHTML = '<button data-tour="a">A</button>';
    const injector = createInjector('browser');
    const service = injector.get(WalkLoomService);
    await service.createTour({ id: 't', steps: [{ target: 'a', title: 'Hi' }], behavior });

    const state = service.state('t') as () => { status: string };
    expect(state().status).toBe('idle');
    await service.start('t');
    expect(state().status).toBe('active');
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('Hi');

    injector.destroy();
    expect(service.getTour('t')).toBeUndefined();
  });

  it('never starts tours on the server', async () => {
    const service = createInjector('server').get(WalkLoomService);
    await service.createTour({ id: 's', steps: [{ type: 'modal', title: 'M' }] });
    await service.start('s');
    expect(service.state('s')()?.status).toBe('idle');
  });

  it('replaces a tour created twice with the same id', async () => {
    const service = new WalkLoomService({ ui: false });
    const first = await service.createTour({ id: 'dup', steps: [] });
    const second = await service.createTour({ id: 'dup', steps: [] });
    expect(first).not.toBe(second);
    expect(service.getTour('dup')).toBe(second);
  });

  it('state$ returns an Observable that emits tour state', async () => {
    document.body.innerHTML = '<button data-tour="a">A</button>';
    const service = new WalkLoomService({ ui: false });
    await service.createTour({ id: 'rx', steps: [{ target: 'a', title: 'RxJS' }], behavior });

    const first = await firstValueFrom(service.state$('rx'));
    expect(first.status).toBe('idle');

    const collected: string[] = [];
    const sub = service
      .state$('rx')
      .pipe(take(3))
      .subscribe((s) => collected.push(s.status));

    await service.start('rx');
    await service.getTour('rx')!.complete();

    expect(collected).toContain('idle');
    expect(collected).toContain('active');
    sub.unsubscribe();
    service.destroyAll();
  });

  it('state() read before createTour() resolves updates when the tour appears and goes', async () => {
    const service = new WalkLoomService({ ui: false });
    const state = service.state('late');
    expect(state()).toBeUndefined();

    await service.createTour({ id: 'late', steps: [{ type: 'modal', title: 'M' }] });
    expect(state()?.status).toBe('idle');
    await service.start('late');
    expect(state()?.status).toBe('active');

    service.destroyTour('late');
    expect(state()).toBeUndefined();
  });

  it('state$ subscribed before the tour exists emits once it is created', async () => {
    const service = new WalkLoomService({ ui: false });
    const values = firstValueFrom(service.state$('later').pipe(take(2), toArray()));
    await service.createTour({ id: 'later', steps: [{ type: 'modal', title: 'M' }] });
    await service.start('later');
    expect((await values).map((s) => s.status)).toEqual(['idle', 'active']);
    service.destroyAll();
  });

  it('setTourTarget / clearTourTarget manage data-tour attribute', () => {
    const el = document.createElement('div');
    setTourTarget(el, 'save-btn');
    expect(el.dataset['tour']).toBe('save-btn');
    clearTourTarget(el);
    expect(el.dataset['tour']).toBeUndefined();
  });
});
