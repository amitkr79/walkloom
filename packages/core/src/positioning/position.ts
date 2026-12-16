import {
  computePosition,
  autoPlacement,
  flip,
  shift,
  offset,
  arrow as arrowMiddleware,
  hide,
  size,
  autoUpdate,
  type Boundary,
  type ReferenceElement,
  type VirtualElement,
  type RootBoundary,
  type Placement as FloatingPlacement,
  type OffsetOptions,
} from '@floating-ui/dom';
import type { Placement, ComputedPosition, PositionConfig } from '../types';

function toFloatingPlacement(p: Placement): FloatingPlacement {
  if (p === 'auto') return 'bottom';
  return p as FloatingPlacement;
}

function resolveOffset(off: number | { x: number; y: number } | undefined): OffsetOptions {
  if (off === undefined) return 12;
  if (typeof off === 'number') return off;
  return { mainAxis: off.y, crossAxis: off.x };
}

/** Maps `PositionConfig.boundary` onto Floating UI's boundary options. */
function boundaryOptions(config: PositionConfig): {
  boundary?: Boundary;
  rootBoundary?: RootBoundary;
} {
  const b = config.boundary;
  if (b === undefined) return {}; // default: every clipping ancestor + viewport
  if (b === 'viewport' || b === 'document') return { rootBoundary: b };
  return { boundary: b };
}

export async function computeStepPosition(
  reference: ReferenceElement,
  floating: HTMLElement,
  config: PositionConfig = {},
  arrowElement?: HTMLElement,
): Promise<ComputedPosition> {
  // Flip/shift keep the tooltip inside `boundary` (default: every clipping
  // ancestor, e.g. a scrolling panel, plus the viewport).
  const bounds = { padding: config.padding ?? 8, ...boundaryOptions(config) };
  const middleware = [offset(resolveOffset(config.offset))];
  const useAuto = config.autoPlacement || config.placement === 'auto';

  if (useAuto) {
    middleware.push(autoPlacement(bounds));
  } else if (config.flip !== false) {
    middleware.push(flip(bounds));
  }

  if (config.shift !== false) {
    middleware.push(shift(bounds));
  }

  // Expose the room left on the chosen side, so a long step can cap its height
  // and scroll its text instead of running off-screen (UI reads the variable).
  middleware.push(
    size({
      ...bounds,
      apply({ availableHeight, elements }) {
        elements.floating.style.setProperty(
          '--wl-available-height',
          `${Math.max(160, Math.floor(availableHeight))}px`,
        );
      },
    }),
  );

  if (config.arrow !== false && arrowElement) {
    middleware.push(arrowMiddleware({ element: arrowElement, padding: 8 }));
  }

  // Detects a reference scrolled out of its clipping container (e.g. a panel),
  // so the UI can hide the tooltip instead of pointing at nothing. The root
  // boundary is the document, not the viewport: scrolling the page itself must
  // never hide the tour's controls.
  middleware.push(
    hide({ strategy: 'referenceHidden', rootBoundary: 'document', ...boundaryOptions(config) }),
  );

  const result = await computePosition(reference, floating, {
    ...(useAuto ? {} : { placement: toFloatingPlacement(config.placement ?? 'bottom') }),
    strategy: config.strategy ?? 'absolute',
    middleware,
  });

  const arrowData = result.middlewareData.arrow;

  return {
    x: result.x,
    y: result.y,
    placement: result.placement as Placement,
    strategy: result.strategy,
    arrow: arrowData ? { x: arrowData.x, y: arrowData.y } : undefined,
    referenceHidden: result.middlewareData.hide?.referenceHidden ?? false,
  };
}

export function createAutoUpdater(
  reference: ReferenceElement,
  floating: HTMLElement,
  onUpdate: (position: ComputedPosition) => void,
  config: PositionConfig = {},
  arrowElement?: HTMLElement,
): () => void {
  return autoUpdate(reference, floating, async () => {
    const position = await computeStepPosition(reference, floating, config, arrowElement);
    onUpdate(position);
  });
}

export interface RectInit {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

/**
 * Builds an anchor at viewport coordinates (canvas, map or chart points).
 * Pass a function to follow a moving point; it is read on every reposition.
 * `contextElement` lets scroll/resize tracking follow the right container.
 *
 * ```ts
 * { target: { virtual: virtualElement(() => ({ x: marker.x, y: marker.y }), canvas) } }
 * ```
 */
export function virtualElement(
  rect: RectInit | (() => RectInit),
  contextElement?: Element,
): VirtualElement {
  return {
    contextElement,
    getBoundingClientRect() {
      const { x, y, width = 0, height = 0 } = typeof rect === 'function' ? rect() : rect;
      return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
    },
  };
}
