import type { Placement } from '@walkloom/core';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Which of the 12 placements a tooltip dropped at `point` means.
 *
 * The side comes from the target's own diagonals, not a fixed 45°: for a wide
 * button, "above" covers a wide wedge, which matches where people actually
 * drop. The alignment comes from where along that side the point falls, in
 * thirds (start / center / end). O(1).
 */
export function placementFromPoint(target: Rect, point: { x: number; y: number }): Placement {
  const cx = target.left + target.width / 2;
  const cy = target.top + target.height / 2;
  // Normalize so the target's diagonals become the ±45° lines.
  const nx = (point.x - cx) / Math.max(target.width / 2, 1);
  const ny = (point.y - cy) / Math.max(target.height / 2, 1);

  let side: 'top' | 'bottom' | 'left' | 'right';
  if (Math.abs(ny) >= Math.abs(nx)) side = ny < 0 ? 'top' : 'bottom';
  else side = nx < 0 ? 'left' : 'right';

  const along =
    side === 'top' || side === 'bottom'
      ? (point.x - target.left) / Math.max(target.width, 1)
      : (point.y - target.top) / Math.max(target.height, 1);
  const align = along < 1 / 3 ? '-start' : along > 2 / 3 ? '-end' : '';
  return `${side}${align}` as Placement;
}

/**
 * Lays out the step flow as layers (columns) of lanes (rows), O(n).
 *
 * A step without a `when` condition is its own layer on the main path. A run
 * of consecutive conditional steps is one fork layer: each is an alternative
 * branch only some users see, drawn side by side. Edges connect every node of
 * a layer to every node of the next, which is exactly the set of paths the
 * engine can take (a step whose condition fails is skipped).
 */
export interface FlowNode {
  id: string;
  index: number;
  layer: number;
  lane: number;
  conditional: boolean;
}

export interface FlowLayout {
  nodes: FlowNode[];
  edges: Array<{ from: string; to: string }>;
  layers: number;
  lanes: number;
}

export function layoutFlow(steps: ReadonlyArray<{ id: string; when?: unknown }>): FlowLayout {
  const nodes: FlowNode[] = [];
  const layers: FlowNode[][] = [];
  for (const [index, step] of steps.entries()) {
    const conditional = !!step.when && Object.keys(step.when as object).length > 0;
    const prev = layers[layers.length - 1];
    const joinFork = conditional && prev?.[0]?.conditional;
    if (!joinFork) layers.push([]);
    const layer = layers[layers.length - 1]!;
    const node: FlowNode = {
      id: step.id,
      index,
      layer: layers.length - 1,
      lane: layer.length,
      conditional,
    };
    layer.push(node);
    nodes.push(node);
  }
  const edges: FlowLayout['edges'] = [];
  for (let i = 0; i + 1 < layers.length; i++) {
    for (const a of layers[i]!)
      for (const b of layers[i + 1]!) edges.push({ from: a.id, to: b.id });
  }
  return {
    nodes,
    edges,
    layers: layers.length,
    lanes: Math.max(1, ...layers.map((l) => l.length)),
  };
}

/**
 * Where a box of `size` sits for `placement` next to `target`, clamped to the
 * viewport. Synchronous and allocation-light, so the builder can reposition
 * its preview in the same animation frame as a drag or scroll (the runtime
 * tooltip uses Floating UI, which is async and does more, e.g. flipping).
 */
export function placeBox(
  target: Rect,
  size: { width: number; height: number },
  placement: Placement,
  viewport: { width: number; height: number },
  gap = 12,
): { x: number; y: number } {
  const [side = 'bottom', align = ''] = placement === 'auto' ? ['bottom'] : placement.split('-');
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  let x: number;
  let y: number;
  if (side === 'top' || side === 'bottom') {
    y = side === 'top' ? target.top - gap - size.height : bottom + gap;
    x =
      align === 'start'
        ? target.left
        : align === 'end'
          ? right - size.width
          : target.left + (target.width - size.width) / 2;
  } else {
    x = side === 'left' ? target.left - gap - size.width : right + gap;
    y =
      align === 'start'
        ? target.top
        : align === 'end'
          ? bottom - size.height
          : target.top + (target.height - size.height) / 2;
  }
  const margin = 8;
  return {
    x: Math.min(Math.max(margin, x), Math.max(margin, viewport.width - size.width - margin)),
    y: Math.min(Math.max(margin, y), Math.max(margin, viewport.height - size.height - margin)),
  };
}
