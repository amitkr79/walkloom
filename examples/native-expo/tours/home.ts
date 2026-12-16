import type { WalkLoomConfig } from '@walkloom/native';

/**
 * Each step targets a view registered with `useTourTarget(name)`.
 *
 * The last step deliberately targets a row far down the list, so you can see
 * scroll-into-view bring it onto the screen before the step is shown.
 */
export const homeTour: Omit<WalkLoomConfig, 'headless' | 'platform'> = {
  id: 'native-home',
  steps: [
    {
      target: 'greeting',
      title: 'Welcome aboard',
      content:
        'This card sits under the stack header. The overlay renders in a Modal, so the header is dimmed too.',
      placement: 'bottom',
    },
    {
      target: 'avatar',
      title: 'Your account',
      content: 'A circular cutout, for avatars and floating buttons.',
      placement: 'bottom',
    },
    {
      target: 'search',
      title: 'Find a ride',
      content:
        'Tap here to search. The tooltip measures itself, so longer copy never runs off-screen.',
      placement: 'bottom',
    },
    {
      target: 'row-14',
      title: 'Further down',
      content: 'This row started below the fold. The tour scrolled it into view first.',
      placement: 'top',
    },
  ],
};

export const profileTour: Omit<WalkLoomConfig, 'headless' | 'platform'> = {
  id: 'native-profile',
  steps: [
    {
      target: 'name-field',
      title: 'Your name',
      content:
        'Focus this field: the tooltip lifts clear of the keyboard instead of hiding behind it.',
      placement: 'bottom',
    },
    {
      target: 'save',
      title: 'Save changes',
      content: 'Press Android back at any point — the tour dismisses instead of navigating away.',
      placement: 'top',
    },
  ],
};
