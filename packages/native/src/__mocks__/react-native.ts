/**
 * Minimal react-native mock for unit tests.
 *
 * There is no Metro/device toolchain in this environment, so React Native code
 * cannot actually run. These mocks let us verify logic and types at the unit
 * level, but the components have NOT been tested on a real device.
 */
import { forwardRef, type ReactNode } from 'react';

export const StyleSheet = {
  create: <T extends Record<string, unknown>>(styles: T): T => styles,
  absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const,
  flatten: (style: unknown) => style,
};

export const Dimensions = {
  get: () => ({ width: 375, height: 812, scale: 2, fontScale: 1 }),
  addEventListener: () => ({ remove: () => {} }),
};

export const Platform = {
  OS: 'ios' as const,
  select: <T>(specifics: { ios?: T; android?: T; default?: T }): T | undefined =>
    specifics.ios ?? specifics.default,
};

export const Animated = {
  View: forwardRef(({ children }: { children?: ReactNode }, _ref: unknown) => children),
  timing: (_value: unknown, _config: unknown) => ({ start: (cb?: () => void) => cb?.() }),
  spring: (_value: unknown, _config: unknown) => ({ start: (cb?: () => void) => cb?.() }),
  Value: class {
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
  },
  parallel: (_anims: unknown[]) => ({ start: (cb?: () => void) => cb?.() }),
  sequence: (_anims: unknown[]) => ({ start: (cb?: () => void) => cb?.() }),
};

export const View = forwardRef(({ children }: { children?: ReactNode }, _ref: unknown) => children);
export const Text = ({ children }: { children?: ReactNode }) => children;
export const TouchableOpacity = forwardRef(
  ({ children }: { children?: ReactNode; onPress?: () => void }, _ref: unknown) => children,
);
export const Modal = ({ children, visible }: { children?: ReactNode; visible?: boolean }) =>
  visible ? children : null;
export const ScrollView = forwardRef(
  ({ children }: { children?: ReactNode }, _ref: unknown) => children,
);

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
