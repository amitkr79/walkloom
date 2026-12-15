<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/native

React Native bindings for WalkLoom: a provider, a view-ref target registry, a headless engine wired to a native platform adapter, hooks, and basic overlay / tooltip components.

> **Status: experimental.** The package is covered by mocked unit tests only (no device runs in CI). Verify on your target iOS and Android devices before shipping. See [Known limitations](#known-limitations).

## Install

```bash
npm install @walkloom/native
```

Peer dependencies: `react` `^18.0.0 || ^19.0.0`, `react-native` `>=0.72.0`.
For persistence, add a storage library such as `@react-native-async-storage/async-storage`.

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

The engine scrolls targets into view with the provider's `scrollTo` when you pass one: `(view, { padding, behavior }) => void | Promise<void>`, scrolling your `ScrollView` / `FlatList` to the target. Without it, the engine leaves scrolling alone (it never applies web scrolling to native views), which is right for screens whose targets are always on screen.

Targets are retried until `behavior.targetTimeout` (default 5000 ms, every `targetRetryInterval`), so a view that mounts just after navigation is still found. The overlay and tooltip measure targets with the provider's `measure` when given, otherwise with `measureInWindow`.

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

- Not verified on devices; `TourOverlay` and `TourTooltip` are deliberately simple (fixed tooltip height estimate, no animation, no RTL handling).
- No built-in navigation adapter or AsyncStorage adapter; wire them as shown above.

## Documentation

- React Native guide: https://walkloom.dev/docs/native
- Configuration: https://walkloom.dev/docs/configuration
- Core concepts: https://walkloom.dev/docs/core-concepts
- Error handling: https://walkloom.dev/docs/error-handling

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/native`).
