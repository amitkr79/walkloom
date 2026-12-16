# WalkLoom native example (Expo)

A small Expo app for checking `@walkloom/native` on a real device. It matches the
shape of a production app — bottom tabs, a stack header, a long scrolling list and
a form — because those are exactly the things that break a tour overlay.

This app is **outside the pnpm workspace** on purpose, so CI's
`pnpm install --frozen-lockfile` doesn't have to resolve the whole React Native
dependency tree. Install it on its own.

## Run it

```sh
# 1. Build the SDK first — the app consumes dist, not src.
cd ../..
pnpm build

# 2. Install and start.
cd examples/native-expo
npm install
npm start
```

Then press `i` for the iOS Simulator or `a` for an Android emulator, or scan the
QR code with Expo Go on a physical device.

After changing SDK source, re-run `pnpm build` at the repo root and reload the
app. `npm start` runs with `-c` to clear the Metro cache, which matters when a
linked package changes.

## What each screen checks

| Screen                                 | What to look for                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Home** → _Start the tour_            | Step 1 dims the **stack header**, and the **bottom tab bar** — a plain absolutely-positioned overlay could not cover either.                                                      |
| Home, step 2                           | A **circular** cutout around the avatar (`shape="circle"`).                                                                                                                       |
| Home, step 3                           | Longer copy: the card **measures itself** and never runs off the bottom.                                                                                                          |
| Home, step 4                           | Row 15 starts **below the fold**; the tour **scrolls it into view** before showing the step.                                                                                      |
| **Sheet** (link on Home)               | Open the sheet, then start the tour: the dim appears **inside the sheet** with the confirm button cut out, not behind it and not as a second stacked modal (`hostMode="inline"`). |
| **Profile** → _Start the profile tour_ | Tap the name field — the tooltip **lifts above the keyboard**.                                                                                                                    |
| Profile, step 2                        | Press **Android back**: the tour dismisses instead of popping the screen.                                                                                                         |
| Any screen, rotate                     | The overlay re-measures and the cutout follows the target.                                                                                                                        |
| iPhone with a notch                    | The card stays clear of the **Dynamic Island** and the **home indicator**.                                                                                                        |

## How it's wired

Safe-area insets and `react-native-svg` are injected through the provider rather
than imported by the package, so `@walkloom/native` needs no native dependency of
its own. See [`app/_layout.tsx`](app/_layout.tsx):

```tsx
const insets = useSafeAreaInsets();

<WalkLoomNativeProvider insets={insets} svg={Svg}>
  {children}
</WalkLoomNativeProvider>;
```

Without `svg` the tour still works — the cutout just has square corners.
Without `insets` it still works — the card just isn't notch-aware.

Scroll-into-view is per screen, since each screen owns its own scroll view. See
[`app/(tabs)/index.tsx`](<app/(tabs)/index.tsx>):

```tsx
const scrollTo = createScrollIntoView(() => scrollRef.current, {
  getOffset: () => offset.current,
});

const engine = useNativeEngine(homeTour, { scrollTo });
```

## Using it against your own app

Point your app's `package.json` at the local build:

```json
{
  "dependencies": {
    "@walkloom/native": "link:../path/to/tour-sdk/sdk/packages/native"
  }
}
```

Then copy the Metro config from [`metro.config.js`](metro.config.js) — it tells
Metro to watch the linked folder and to resolve a single copy of
`react`/`react-native`, which otherwise causes an invalid-hook-call error.
