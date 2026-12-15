import { describe, it, expect, afterEach, vi } from 'vitest';
import { setContent } from '../dom';
import { ProgressIndicator } from '../components/progress';
import { BannerManager } from '../components/banner';
import { HotspotManager } from '../components/hotspot';
import { SlideoutRenderer } from '../components/slideout';
import { ModalRenderer } from '../components/modal';
import { BeaconRenderer } from '../components/beacon';

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
});

describe('setContent', () => {
  it('renders strings as text by default (no HTML injection)', () => {
    const el = document.createElement('div');
    setContent(el, '<img src=x onerror=alert(1)>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('requires a sanitizer for HTML', () => {
    const el = document.createElement('div');
    expect(() => setContent(el, '<b>x</b>', { allowHTML: true })).toThrow(/sanitize/);
  });

  it('renders sanitized HTML when allowed', () => {
    const el = document.createElement('div');
    setContent(el, '<b>bold</b><script>bad()</script>', {
      allowHTML: true,
      sanitize: (html) => html.replace(/<script[\s\S]*?<\/script>/g, ''),
    });
    expect(el.querySelector('b')?.textContent).toBe('bold');
    expect(el.querySelector('script')).toBeNull();
  });
});

describe('ProgressIndicator', () => {
  it('reuses dots and marks state', () => {
    const p = new ProgressIndicator({ style: 'dots' });
    p.update(1, 4);
    expect(p.element.children).toHaveLength(4);
    expect(p.element.children[0]!.className).toContain('--completed');
    expect(p.element.children[1]!.className).toContain('--current');
    const firstDot = p.element.children[0];
    p.update(2, 4);
    expect(p.element.children[0]).toBe(firstDot);
    expect(p.element.getAttribute('aria-valuenow')).toBe('3');
  });

  it('renders bar and fraction styles', () => {
    const bar = new ProgressIndicator({ style: 'bar' });
    bar.update(0, 4);
    expect((bar.element.firstElementChild as HTMLElement).style.width).toBe('25%');
    const frac = new ProgressIndicator({ style: 'fraction', label: (c, t) => `${c}/${t}` });
    frac.update(2, 5);
    expect(frac.element.textContent).toBe('3/5');
  });
});

describe('BannerManager', () => {
  it('stacks banners and dismisses with persistence', () => {
    const banners = new BannerManager();
    const onDismiss = vi.fn();
    banners.show({ id: 'a', content: 'A', persistDismissal: true, onDismiss });
    banners.show({ id: 'b', content: 'B' });
    expect(document.querySelectorAll('.walkloom-banner-stack--top .walkloom-banner')).toHaveLength(
      2,
    );

    document
      .querySelector<HTMLButtonElement>('[data-banner-id="a"] .walkloom-banner__close')!
      .click();
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(banners.has('a')).toBe(false);
    expect(new BannerManager().show({ id: 'a', content: 'A', persistDismissal: true })).toBe(false);
  });

  it('auto-dismisses after the timeout, pausing on hover', () => {
    vi.useFakeTimers();
    const banners = new BannerManager();
    banners.show({ id: 't', content: 'T', autoDismiss: 1000 });
    const node = document.querySelector('[data-banner-id="t"]')!;
    vi.advanceTimersByTime(500);
    node.dispatchEvent(new Event('mouseenter'));
    vi.advanceTimersByTime(2000);
    expect(banners.has('t')).toBe(true);
    node.dispatchEvent(new Event('mouseleave'));
    vi.advanceTimersByTime(600);
    expect(banners.has('t')).toBe(false);
  });
});

describe('HotspotManager', () => {
  it('adds concurrent hotspots and dismisses on click', () => {
    document.body.innerHTML =
      '<button data-tour="one">1</button><button data-tour="two">2</button>';
    const onClick = vi.fn();
    const hotspots = new HotspotManager({ persistKey: 'hs' });
    expect(hotspots.add({ id: 'one', target: 'one', title: 'One', onClick })).toBe(true);
    expect(hotspots.add({ id: 'two', target: 'two', title: 'Two' })).toBe(true);
    expect(document.querySelectorAll('.walkloom-beacon')).toHaveLength(2);

    document.querySelector<HTMLButtonElement>('.walkloom-beacon[aria-label="One"]')!.click();
    expect(onClick).toHaveBeenCalledOnce();
    expect(hotspots.has('one')).toBe(false);
    expect(new HotspotManager({ persistKey: 'hs' }).add({ id: 'one', target: 'one' })).toBe(false);
    hotspots.destroy();
    expect(document.querySelectorAll('.walkloom-beacon')).toHaveLength(0);
  });

  it('returns false when the target is missing', () => {
    expect(new HotspotManager().add({ id: 'x', target: 'missing' })).toBe(false);
  });
});

describe('BeaconRenderer', () => {
  it('renders an accessible button', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const onClick = vi.fn();
    const node = new BeaconRenderer(document.body).show(target, { label: 'Tip', onClick });
    expect(node.tagName).toBe('BUTTON');
    expect(node.getAttribute('aria-label')).toBe('Tip');
    node.click();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('SlideoutRenderer', () => {
  it('closes on Escape unless persistent', () => {
    const onClose = vi.fn();
    const slideout = new SlideoutRenderer(document.body);
    const root = slideout.show({ title: 'Guide', content: 'Body', side: 'left', onClose });
    expect(root.className).toContain('walkloom-slideout--left');
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledOnce();

    const persistent = slideout.show({ title: 'P', persistent: true, onClose });
    expect(persistent.querySelector('.walkloom-slideout__close')).toBeNull();
    persistent.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('toggles collapsed state', () => {
    const slideout = new SlideoutRenderer(document.body);
    const root = slideout.show({ title: 'C', collapsible: true });
    root.querySelector<HTMLButtonElement>('.walkloom-slideout__toggle')!.click();
    expect(root.classList.contains('walkloom-slideout--collapsed')).toBe(true);
  });
});

describe('ModalRenderer', () => {
  it('closes on Escape and restores focus', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const onClose = vi.fn();
    const modal = new ModalRenderer(document.body);
    modal.show({ title: 'M', content: 'Body', onClose, onAction: () => {} });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(opener);
  });
});
