<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/native

React Native bindings for WalkLoom: a provider, a view-ref target registry, a headless engine wired to a native platform adapter, hooks, and overlay / tooltip components.

The overlay renders inside a transparent `Modal`, so it covers bottom tab bars and
stack headers. The tooltip measures its own height before positioning, keeps clear
of safe-area insets and the keyboard, and the spotlight re-measures its target
until the view has actually laid out.

> **Status: beta.** Unit tests cover the layout maths and measurement logic; CI has
> no device runner. A runnable Expo harness lives in
> [`examples/native-expo`](https://github.com/amitkr79/walkloom/tree/main/examples/native-expo) —
> run it on your target iOS and Android devices before shipping.

## Install

```bash
npm install @walkloom/native
```

Peer dependencies: `react` `^18.0.0 || ^19.0.0`, `react-native` `>=0.72.0`.
For persistence, add a storage library such as `@react-native-async-storage/async-storage`.

No native modules are required. Two optional integrations are **injected** through
the provider rather than imported, so Metro never has to resolve them for apps
that don't use them:

| Inject                                         | Gains                                                      | Without it                        |
| ---------------------------------------------- | ---------------------------------------------------------- | --------------------------------- |
| `insets` from `react-native-safe-area-context` | Tooltip clears notches, Dynamic Island and home indicators | Positioned against the raw window |
| `svg` from `react-native-svg`                  | Masked spotlight with rounded corners and a `circle` shape | Square-cornered cutout            |

```tsx
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Svg from 'react-native-svg';

const insets = useSafeAreaInsets();

<WalkLoomNativeProvider insets={insets} svg={Svg}>
  {children}
</WalkLoomNativeProvider>;
```

## Quick start

```tsx
import { View, Text, Pressable } from 'react-native';
import {
  WalkLoomNativeProvider,
  TourTarget,
  TourOverlay,
  TourTooltip,
  useNativeEngine,
  useNativeTour,
} from '@walkloom/native';

function Home() {
  const engine = useNativeEngine({
    id: 'onboarding',
    steps: [
      { target: 'new-project', title: 'Create a project', content: 'Everything starts here.' },
    ],
    behavior: { scrollBehavior: 'none' }, // see "Scrolling" below
  });
  const tour = useNativeTour(engine);

  return (
    <View style={{ flex: 1 }}>
      <TourTarget name="new-project">
        <Pressable>
          <Text>New project</Text>
        </Pressable>
      </TourTarget>
      <Pressable onPress={() => void tour.start()}>
        <Text>Take the tour</Text>
      </Pressable>

      {/* Render last so they sit above the screen content. */}
      <TourOverlay engine={engine} onPress={() => void tour.skip()} />
      <TourTooltip engine={engine} />
    </View>
  );
}

export default function App() {
  return (
    <WalkLoomNativeProvider>
      <Home />
    </WalkLoomNativeProvider>
  );
}
```

String targets are looked up by name in the provider's view registry. Register views with `<TourTarget name>` (clones its single child with a ref) or `useTourTarget<View>(name)` (returns a ref to attach yourself). For `TargetConfig` objects, the `tour`, `testId` or `selector` field is used as the name.

## Entry points

| Import             | Purpose                                            |
| ------------------ | -------------------------------------------------- |
| `@walkloom/native` | Everything below. ESM + CJS, `sideEffects: false`. |

## API

| Export                                 | Kind      | Notes                                                                                                                                                                                                      |
| -------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WalkLoomNativeProvider`               | component | Owns the view registry. Optional `scrollTo` and `measure` functions are passed to the platform adapter.                                                                                                    |
| `useNativeEngine(config)`              | hook      | Creates one headless `WalkLoomEngine` with the native platform adapter (`WalkLoomConfig` minus `headless` / `platform`). Created once per mount; the config is read on first render. Destroyed on unmount. |
| `useNativeTour(engine)`                | hook      | `state`, `isActive`, `start`, `next`, `prev`, `goTo`, `skip`, `complete`.                                                                                                                                  |
| `useNativeStep(engine)`                | hook      | `step`, `index`, `total`, `progress`, `isFirst`, `isLast`.                                                                                                                                                 |
| `useTourTarget<T>(name)`               | hook      | Registers a view ref under `name`; unregistered on unmount.                                                                                                                                                |
| `TourTarget`                           | component | `name`, single `children` element.                                                                                                                                                                         |
| `TourOverlay`                          | component | Full-screen dimmed overlay with a cutout around the target. `engine`, `color`, `opacity`, `onPress`, `children`.                                                                                           |
| `TourTooltip`                          | component | Tooltip positioned near the target. `renderContent(ctx)` replaces the body; `ctx` has `title`, `content`, `index`, `total`, `isFirst`, `isLast`, `next`, `prev`, `skip`.                                   |
| `useMeasure(ref)`                      | hook      | Returns `() => Promise<PlatformRect>` via `measureInWindow`.                                                                                                                                               |
| `createNativePlatform`, `ViewRegistry` | advanced  | Build the `PlatformAdapter` yourself, e.g. to drive `WalkLoomEngine` outside React.                                                                                                                        |

## Production setup

### Persistence (AsyncStorage, per user)

Browser storage does not exist in React Native, so persistence needs `storage: 'custom'` and an adapter:

```tsx
import AsyncStorage from '@react-native-async-storage/async-storage';

const engine = useNativeEngine({
  id: 'onboarding',
  steps,
  persistence: {
    enabled: true,
    storage: 'custom',
    key: `walkloom:${user.id}`, // one record per user
    expiresAfter: '90d',
    customStorage: {
      get: (key) => AsyncStorage.getItem(key),
      set: (key, value) => AsyncStorage.setItem(key, value),
      remove: (key) => AsyncStorage.removeItem(key),
    },
  },
});

// Start once per user: skip if a previous session finished or dismissed it.
useEffect(() => {
  void engine.getSavedProgress().then((saved) => {
    if (!saved?.completed && !saved?.dismissed) void engine.start();
  });
}, [engine]);
```

### Navigation (React Navigation)

A step's `onBeforeShow` runs before its target is resolved, and resolution retries until `behavior.targetTimeout`. Navigate there, and the target is found once the next screen mounts and registers it:

```tsx
import { createNavigationContainerRef } from '@react-navigation/native';

type RootStackParamList = { Home: undefined; Settings: undefined };
export const navigationRef = createNavigationContainerRef<RootStackParamList>();
// <NavigationContainer ref={navigationRef}> ... </NavigationContainer>

const steps = [
  { target: 'new-project', title: 'Create a project' },
  {
    target: 'notifications-toggle',
    title: 'Notifications',
    onBeforeShow: () => {
      if (navigationRef.isReady()) navigationRef.navigate('Settings');
    },
  },
];

const engine = useNativeEngine({
  id: 'onboarding',
  steps,
  behavior: { scrollBehavior: 'none', targetTimeout: 5000 },
});
```

Mount the provider above `NavigationContainer`, and render `TourOverlay` / `TourTooltip` in a component that stays mounted across screens (for example next to the navigator in your root layout), so the tour survives navigation.

### Scrolling

`createScrollIntoView` builds the `scrollTo` handler for you. Because each screen
owns its own scroll view, pass it per screen as the second argument to
`useNativeEngine` rather than on the provider:

```tsx
const scrollRef = useRef<ScrollView>(null);
const offset = useRef(0);

const [scrollTo] = useState(() =>
  createScrollIntoView(() => scrollRef.current, { getOffset: () => offset.current }),
);

const engine = useNativeEngine(tourConfig, { scrollTo });

<ScrollView
  ref={scrollRef}
  onScroll={(e) => (offset.current = e.nativeEvent.contentOffset.y)}
  scrollEventThrottle={16}
>
```

It accepts a `ScrollView`, a `FlatList`/`SectionList` (via `scrollToOffset`) or an
`Animated.ScrollView`. Targets already comfortably on screen are left alone.
Tracking `getOffset` is optional but makes the final position accurate, since
measurements are window-relative.

For a list rendered with `inverted` — a chat transcript, including `GiftedChat` —
pass `inverted: true`. Offsets run opposite to the screen axis there, so without
it the list scrolls the wrong way:

```tsx
createScrollIntoView(() => listRef.current, { inverted: true });
```

Without any `scrollTo` the engine leaves scrolling alone — correct for screens
whose targets are always visible.

### Measurement

Targets are retried until `behavior.targetTimeout` (default 5000 ms). Separately,
each measurement is retried while the view reports a 0×0 rect, which is what a
freshly navigated or just-mounted view does on its first frame — without this the
spotlight parks itself in the top-left corner. The overlay also re-measures on
layout, so rotation and split-screen stay correct.

Use the provider's `measure` for custom or nested layouts; otherwise the view's own
`measureInWindow` is used.

### Theming

The default matches the web SDK: ink primary, zinc neutrals, hairline border, soft
layered shadow. Override per field:

```tsx
<WalkLoomNativeProvider theme={{ primary: '#2563eb', radius: 20 }}>
```

`darkNativeTheme` is exported for dark mode. For full control, pass
`renderContent` to `TourTooltip` — it receives the resolved theme alongside the
step data.

### Overlay options

```tsx
<TourOverlay
  engine={engine}
  shape="circle" // round cutout, for avatars and FABs
  radius={16} // corner radius when shape is 'rect'
  padding={8} // gap between the target and the cutout
  duration={220} // fade, honouring Reduce Motion
  dismissOnBack // Android back dismisses the tour (default true)
  onPress={() => void tour.skip()}
>
  <TourTooltip engine={engine} />
</TourOverlay>
```

Render `TourTooltip` as a child of `TourOverlay` so it goes inside the same
`Modal`; rendering it as a sibling puts it behind the dim.

### Steps inside your own Modal or bottom sheet

Two React Native modals are **separate native windows with no defined z-order
between them**. The default `hostMode="modal"` is what lets the overlay cover a
tab bar or header — but it means that for a step whose target lives inside your
own `Modal`, `RBSheet`, picker or image viewer, a second modal would land
unpredictably (and on iOS, presenting over an already-presented modal can fail).

Use `hostMode="inline"` there. The overlay then renders into the normal view tree
and measures its host's window offset, so the cutout still lands on the target:

```tsx
<Modal visible={open}>
  <View style={sheetStyles}>
    <View ref={confirmRef}>…</View>

    {/* No Modal of its own: mount inside the sheet's content view. */}
    <TourOverlay engine={engine} hostMode="inline">
      <TourTooltip engine={engine} />
    </TourOverlay>
  </View>
</Modal>
```

`hostMode="auto"` picks for you, from a flag on the provider:

```tsx
<WalkLoomNativeProvider modalOpen={sheetOpen}>
  …
<TourOverlay engine={engine} hostMode="auto" />
```

| `hostMode`        | Mounts in                                | Use for                                      |
| ----------------- | ---------------------------------------- | -------------------------------------------- |
| `modal` (default) | A transparent `Modal`                    | Normal screens — covers tab bars and headers |
| `inline`          | The normal view tree                     | Targets inside your own Modal or sheet       |
| `auto`            | `inline` while `modalOpen`, else `modal` | Screens that do both                         |

Inline mode fills its parent, so mount it as a direct child of the sheet's content
view. It cannot dim anything outside that view.

### Analytics and errors

```tsx
useEffect(() => {
  const onShow = ({ stepId, stepIndex }: { stepId: string; stepIndex: number }) =>
    track('tour_step_viewed', { stepId, stepIndex }); // your analytics client
  engine.on('step:show', onShow);
  return () => engine.off('step:show', onShow);
}, [engine]);
```

Pass `onError` / `onComplete` / `onSkip` in the `useNativeEngine` config for lifecycle hooks.

### Testing

The package's own tests run under Vitest with `react-native` mocked. In Jest with the `react-native` preset, render inside `WalkLoomNativeProvider` and drive the engine directly (`await engine.start()`, then assert on `engine.getState()`).

## Known limitations

- **No device runs in CI.** The layout maths, measurement retry and scroll
  resolution are unit-tested, but rendering is not. Run
  [`examples/native-expo`](https://github.com/amitkr79/walkloom/tree/main/examples/native-expo)
  on your own devices before shipping.
- **No navigation adapter.** A tour whose steps live on different screens needs you
  to drive navigation yourself between steps; the registry is not screen-scoped, so
  two screens must not register the same target name.
- **Inline mode can only dim its own host.** A step inside a sheet uses
  `hostMode="inline"`, which fills the sheet — it cannot dim the screen behind it.
- **No RTL mirroring.** Horizontal placement is computed left-to-right.
- No AsyncStorage adapter; wire persistence as shown above.

## Documentation

- React Native guide: https://walkloom-sdk.vercel.app/docs/native
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- Core concepts: https://walkloom-sdk.vercel.app/docs/core-concepts
- Error handling: https://walkloom-sdk.vercel.app/docs/error-handling

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/native`).
