export interface A11yConfig {
  announceStepChanges?: boolean;
  ariaLiveRegion?: 'polite' | 'assertive';
  roleDescription?: string;
}

let liveRegion: HTMLElement | null = null;

function getLiveRegion(politeness: 'polite' | 'assertive' = 'polite'): HTMLElement {
  if (liveRegion) return liveRegion;

  liveRegion = document.createElement('div');
  liveRegion.setAttribute('role', 'status');
  liveRegion.setAttribute('aria-live', politeness);
  liveRegion.setAttribute('aria-atomic', 'true');
  Object.assign(liveRegion.style, {
    position: 'absolute',
    width: '1px',
    height: '1px',
    padding: '0',
    margin: '-1px',
    overflow: 'hidden',
    clip: 'rect(0, 0, 0, 0)',
    whiteSpace: 'nowrap',
    border: '0',
  });
  liveRegion.setAttribute('data-walkloom-live', '');
  document.body.appendChild(liveRegion);

  return liveRegion;
}

export function announce(message: string, politeness?: 'polite' | 'assertive'): void {
  const region = getLiveRegion(politeness);
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

export function announceStepChange(
  stepTitle: string | undefined,
  stepIndex: number,
  totalSteps: number,
): void {
  const title = stepTitle ?? `Step ${stepIndex + 1}`;
  announce(`${title}. Step ${stepIndex + 1} of ${totalSteps}.`);
}

export function announceTourStart(_tourId: string, totalSteps: number): void {
  announce(`Product tour started. ${totalSteps} steps.`);
}

export function announceTourComplete(): void {
  announce('Product tour completed.');
}

export function announceTourSkipped(): void {
  announce('Product tour skipped.');
}

export function cleanupLiveRegion(): void {
  if (liveRegion) {
    liveRegion.remove();
    liveRegion = null;
  }
}

export function setStepAriaAttributes(
  element: HTMLElement,
  stepIndex: number,
  totalSteps: number,
  title?: string,
): void {
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-modal', 'false');
  element.setAttribute('aria-label', title ?? `Tour step ${stepIndex + 1} of ${totalSteps}`);
  element.setAttribute('aria-roledescription', 'tour step');
}
