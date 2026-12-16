---
'@walkloom/native': minor
---

Make the React Native layer work in a real app: Modal-hosted overlay, measured
tooltip, measurement retry, safe-area and keyboard awareness, Android back,
scroll-into-view, masked spotlight and the premium theme.

Fixes that change observable behaviour:

- **The overlay is no longer painted over by navigation chrome.** `TourOverlay`
  renders inside a transparent `Modal` (`statusBarTranslucent`,
  `presentationStyle="overFullScreen"`), so it covers bottom tab bars, stack
  headers and any ancestor with `overflow: hidden`. Render `TourTooltip` as a
  _child_ of `TourOverlay` so it shares that Modal.
- **The tooltip measures its own height** via `onLayout` instead of assuming 80 px,
  so the flip-and-clamp logic uses the real box and a tall card can no longer run
  off the bottom of the screen. It stays hidden until measured, so there is no
  first-frame flash at the wrong position.
- **Measurement retries while a view reports 0×0**, which is what a freshly
  navigated or just-mounted view does on its first frame. Previously that parked
  the spotlight in the top-left corner. The overlay also re-measures on layout, so
  rotation and split-screen follow the target.
- **Safe-area insets and keyboard height are respected**, so the card clears
  notches, Dynamic Island, home indicators and the on-screen keyboard.
- **Android back dismisses the tour** instead of navigating the screen away and
  leaving an orphaned overlay (`dismissOnBack`, default true).

- **Steps inside your own Modal or bottom sheet now have a path.** Because two
  React Native modals are separate native windows with no defined z-order,
  `TourOverlay` takes `hostMode: 'modal' | 'inline' | 'auto'`. `modal` (default) is
  what covers tab bars and headers; `inline` drops the Modal and renders into the
  normal view tree, measuring its host's window offset so the cutout still lands on
  the target; `auto` switches on the provider's new `modalOpen` flag.
- **`createScrollIntoView` handles inverted lists** via `inverted: true`. Offsets run
  opposite to the screen axis on an inverted list (chat transcripts, `GiftedChat`),
  so without it the list scrolled the wrong way.

New API:

- `createScrollIntoView(source, options)` builds the `scrollTo` handler, accepting a
  `ScrollView`, `FlatList`/`SectionList` or `Animated.ScrollView`. Pass it per
  screen via the new second argument to `useNativeEngine(config, { scrollTo, measure })`,
  since each screen owns its own scroll view.
- `Spotlight` with `shape: 'rect' | 'circle'` and a corner `radius`. Inject
  `react-native-svg` through the provider's `svg` prop for a properly masked
  cutout; without it the previous four-rectangle fallback is used, with square
  corners.
- Provider accepts `insets` (pass `useSafeAreaInsets()`), `svg`, and `theme`.
  Both integrations are injected rather than imported, so the package still has no
  required native dependency and Metro never resolves them for apps that don't
  use them.
- `defaultNativeTheme` and `darkNativeTheme`, matching the web SDK's ink/zinc
  default. `TourTooltip`'s `renderContent` now receives the resolved theme.
- `measureTargetWithRetry`, `isUsableRect`, `useTargetRect`, `useKeyboardHeight`,
  `useBackHandler` and `computeTooltipPosition` are exported for custom UI layers.

Fade and slide transitions honour the system Reduce Motion setting.

A runnable Expo harness is added at `examples/native-expo` (bottom tabs, stack
header, a long list, a form and a bottom sheet) so the package can be verified on a
device. It sits outside the pnpm workspace so CI's frozen-lockfile install stays
fast.
