import { installHook } from '@walkloom/devtools/hook';

// Runs in the page's MAIN world at document_start, before any app script, so
// every WalkLoomEngine registers itself. This is all that runs on a page
// until a DevTools panel connects: no agent, no listeners, no timers.
installHook(window);
