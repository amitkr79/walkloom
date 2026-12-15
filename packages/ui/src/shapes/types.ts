export type ShapeName = 'rect' | 'blob' | 'speechBubble' | 'handDrawnRect' | 'shield' | 'ellipse';

export interface WobbleConfig {
  /** Wobble intensity 0–1 (0 = clean, 1 = maximum hand-drawn look). Default 0.5. */
  intensity?: number;
  /** Seed for deterministic randomness. Same seed = same wobble. */
  seed?: number;
  /** Whether to draw a second, lighter stroke pass for pencil effect. Default false. */
  doubleStroke?: boolean;
}

export interface TooltipShapeConfig {
  /** Named shape or custom SVG path string. */
  shape?: ShapeName | string;
  wobble?: WobbleConfig | false;
  /** Fill color (CSS). Default: inherits from pack tokens --wl-color-bg. */
  fill?: string;
  /** Stroke color (CSS). Default: inherits from pack tokens --wl-color-border. */
  stroke?: string;
  /** Stroke width in px. Default 1.5. */
  strokeWidth?: number;
  /** Whether to animate path morph between steps. Default false. */
  morph?: boolean;
  /** Extra SVG filter or glow definition id. */
  filter?: string;
  /** Extra CSS class(es) added to the SVG element. */
  className?: string;
}

export interface SpotlightShapeConfig {
  shape?: 'rect' | 'blob' | 'handDrawnRect' | 'ellipse';
  wobble?: WobbleConfig | false;
}

export type AnnotationStyle =
  | 'marker'
  | 'circle'
  | 'underline'
  | 'strikethrough'
  | 'bracket'
  | 'box'
  | 'arrow'
  | 'redline'
  | 'diff-add'
  | 'diff-del'
  | 'code-comment'
  | 'ember';

export interface AnnotationConfig {
  text: string;
  style: AnnotationStyle;
  color?: string;
  wobble?: WobbleConfig | false;
}

export interface StepHighlight {
  text: string;
  style: AnnotationStyle;
  color?: string;
}

export interface PackShape {
  /** Default tooltip shape for all steps. */
  tooltip?: TooltipShapeConfig;
  /** Default spotlight cutout shape. */
  spotlight?: SpotlightShapeConfig;
  /** Default wobble config applied to all shapes in this pack. */
  wobble?: WobbleConfig;
}
