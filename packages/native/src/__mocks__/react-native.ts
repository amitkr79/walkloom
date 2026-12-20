/**
 * Minimal react-native mock for unit tests.
 *
 * Verifies logic, layout maths and types at the unit level. Rendering
 * behaviour still needs a real device or simulator; see
 * `examples/native-expo` for the runnable harness.
 */
import { forwardRef, type ReactNode } from 'react';

export const StyleSheet = {
  create: <T extends Record<string, unknown>>(styles: T): T => styles,
  absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const,
  flatten: (style: unknown) => style,
};

type DimensionListener = (e: { window: { width: number; height: number } }) => void;
const dimensionListeners = new Set<DimensionListener>();

export const Dimensions = {
  get: () => ({ width: 375, height: 812, scale: 2, fontScale: 1 }),
  addEventListener: (_type: string, cb: DimensionListener) => {
    dimensionListeners.add(cb);
    return { remove: () => dimensionListeners.delete(cb) };
  },
};

export const Platform = {
  OS: 'ios' as const,
  select: <T>(specifics: { ios?: T; android?: T; default?: T }): T | undefined =>
    specifics.ios ?? specifics.default,
};

class AnimatedValue {
  _value: number;
  constructor(val: number) {
    this._value = val;
  }
  setValue(val: number) {
    this._value = val;
  }
  interpolate(_config: { inputRange: number[]; outputRange: number[] }) {
    return this;
  }
}

export const Animated = {
  View: forwardRef(({ children }: { children?: ReactNode }, _ref: unknown) => children),
  timing: (value: unknown, config: { toValue: number }) => ({
    start: (cb?: () => void) => {
      if (value instanceof AnimatedValue) value.setValue(config.toValue);
      cb?.();
    },
  }),
  spring: (_value: unknown, _config: unknown) => ({ start: (cb?: () => void) => cb?.() }),
  Value: AnimatedValue,
  parallel: (_anims: unknown[]) => ({ start: (cb?: () => void) => cb?.() }),
  sequence: (_anims: unknown[]) => ({ start: (cb?: () => void) => cb?.() }),
};

export const View = forwardRef(({ children }: { children?: ReactNode }, _ref: unknown) => children);
export const Text = ({ children }: { children?: ReactNode }) => children;
export const TouchableOpacity = forwardRef(
  ({ children }: { children?: ReactNode; onPress?: () => void }, _ref: unknown) => children,
);
export const Pressable = forwardRef(
  ({ children }: { children?: ReactNode; onPress?: () => void }, _ref: unknown) => children,
);
export const Modal = ({ children, visible }: { children?: ReactNode; visible?: boolean }) =>
  visible ? children : null;
export const ScrollView = forwardRef(
  ({ children }: { children?: ReactNode }, _ref: unknown) => children,
);

type KeyboardListener = (e: { endCoordinates?: { height: number } }) => void;
const keyboardListeners = new Map<string, Set<KeyboardListener>>();

export const Keyboard = {
  addListener: (event: string, cb: KeyboardListener) => {
    let set = keyboardListeners.get(event);
    if (!set) keyboardListeners.set(event, (set = new Set()));
    set.add(cb);
    return { remove: () => set!.delete(cb) };
  },
  /** Test helper: fire a keyboard event. */
  __emit: (event: string, height: number) => {
    for (const cb of keyboardListeners.get(event) ?? []) cb({ endCoordinates: { height } });
  },
};

type BackListener = () => boolean;
const backListeners = new Set<BackListener>();

export const BackHandler = {
  addEventListener: (_event: string, cb: BackListener) => {
    backListeners.add(cb);
    return { remove: () => backListeners.delete(cb) };
  },
  /** Test helper: simulate a hardware back press. Returns true if handled. */
  __press: (): boolean => {
    for (const cb of backListeners) if (cb()) return true;
    return false;
  },
  __count: () => backListeners.size,
};

export const findNodeHandle = (_ref: unknown): number | null => 42;

export const UIManager = {
  measure: (
    _node: number,
    cb: (x: number, y: number, w: number, h: number, px: number, py: number) => void,
  ) => cb(0, 0, 100, 40, 50, 100),
  measureInWindow: (_node: number, cb: (x: number, y: number, w: number, h: number) => void) =>
    cb(50, 100, 100, 40),
};

export const AccessibilityInfo = {
  isReduceMotionEnabled: () => Promise.resolve(false),
  addEventListener: () => ({ remove: () => {} }),
};

export const I18nManager = {
  isRTL: false,
};
