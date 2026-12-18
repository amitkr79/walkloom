---
'@walkloom/ui': patch
---

Improve mobile responsiveness and viewport edge-case handling:

- Use `dvh` sizing with `vh` fallback on tooltips and bottom sheets for mobile browser chrome.
- Clamp floating tooltip `min-width` to viewport width and add horizontal safe-area insets on notched landscape devices.
- Track `window.visualViewport` so open bottom sheets lift cleanly above the on-screen keyboard.
- Live-switch between floating tooltip and bottom sheet on `resize` / `orientationchange` when `mobileSheet` is enabled, and re-check overlap via `ResizeObserver` when media grows the sheet.
- Auto-fallback `left`/`right` placements to `bottom` on viewports `<= 640px`.
