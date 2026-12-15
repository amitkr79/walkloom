import type { UserClassification, UserLevel, UserSignal } from './providers';

export type AdaptiveActionType =
  | 'continue'
  | 'show_hint'
  | 'show_detailed_explanation'
  | 'simplify_remaining'
  | 'skip_basics'
  | 'offer_skip_to_end'
  | 'add_sub_step'
  | 'pause_and_welcome_back'
  | 'suggest_break';

export interface BehaviorFeatures {
  avgDwellTime: number;
  skipRate: number;
  backRate: number;
  rageClicks: number;
  hesitationCount: number;
  scrollCount: number;
  idleCount: number;
  tabHiddenCount: number;
  proactiveClicks: number;
  totalSteps: number;
  completedSteps: number;
  progressVelocity: number;
}

export interface DecisionLeaf {
  level: UserLevel;
  behavior: NonNullable<UserClassification['behavior']>;
  action: AdaptiveActionType;
  confidence: number;
  traits: string[];
}

export interface DecisionBranch {
  feature: keyof BehaviorFeatures;
  op: '>' | '>=' | '<' | '<=';
  threshold: number;
  trueBranch: DecisionTreeNode;
  falseBranch: DecisionTreeNode;
}

export type DecisionTreeNode = DecisionBranch | { leaf: DecisionLeaf };

export interface DecisionThresholds {
  dwellFastMs?: number;
  dwellSlowMs?: number;
  skipRateHigh?: number;
  backRateHigh?: number;
  rageClickThreshold?: number;
  hesitationThreshold?: number;
  idleThreshold?: number;
  tabHiddenThreshold?: number;
  velocityExpert?: number;
}

export interface DecisionTreeVariant {
  id: string;
  weight: number;
  tree: DecisionTreeNode;
}

/** Extracts numeric behavioral features from raw signals in a single O(n) pass. */
export function extractBehaviorFeatures(
  signals: readonly UserSignal[],
  startTimeMs: number,
  nowMs = Date.now(),
): BehaviorFeatures {
  let dwellSum = 0;
  let dwellCount = 0;
  let skips = 0;
  let backs = 0;
  let rageClicks = 0;
  let hesitationCount = 0;
  let scrollCount = 0;
  let idleCount = 0;
  let tabHiddenCount = 0;
  let proactiveClicks = 0;
  let completedSteps = 0;

  for (const s of signals) {
    switch (s.type) {
      case 'dwell':
        dwellSum += typeof s.value === 'number' ? s.value : 0;
        dwellCount++;
        break;
      case 'skip':
        skips++;
        break;
      case 'back':
        backs++;
        break;
      case 'rage-click':
        rageClicks++;
        break;
      case 'hesitation':
        hesitationCount++;
        break;
      case 'scroll':
        scrollCount++;
        break;
      case 'idle':
        idleCount++;
        break;
      case 'tab-hidden':
        tabHiddenCount++;
        break;
      case 'click':
        if (
          s.value &&
          typeof s.value === 'object' &&
          (s.value as { proactive?: boolean }).proactive
        ) {
          proactiveClicks++;
        }
        break;
      case 'complete':
        completedSteps++;
        break;
    }
  }

  const totalSteps = dwellCount + skips;
  const elapsedMin = Math.max(1e-6, (nowMs - startTimeMs) / 60_000);
  return {
    avgDwellTime: dwellCount > 0 ? dwellSum / dwellCount : 5000,
    skipRate: totalSteps > 0 ? skips / totalSteps : 0,
    backRate: totalSteps > 0 ? backs / totalSteps : 0,
    rageClicks,
    hesitationCount,
    scrollCount,
    idleCount,
    tabHiddenCount,
    proactiveClicks,
    totalSteps,
    completedSteps,
    progressVelocity: totalSteps / elapsedMin,
  };
}

function cmp(a: number, op: DecisionBranch['op'], b: number): boolean {
  switch (op) {
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
  }
}

/** Iterative O(depth) traversal — zero runtime allocations or LLM cost. */
export function evaluateDecisionTree(
  root: DecisionTreeNode,
  features: BehaviorFeatures,
): DecisionLeaf {
  let node: DecisionTreeNode = root;
  while (!('leaf' in node)) {
    node = cmp(features[node.feature], node.op, node.threshold)
      ? node.trueBranch
      : node.falseBranch;
  }
  return node.leaf;
}

/** Compact leaf constructor; `traits` is space-separated (smaller than array literals). */
function leaf(
  level: DecisionLeaf['level'],
  behavior: DecisionLeaf['behavior'],
  action: AdaptiveActionType,
  confidence: number,
  traits: string,
): DecisionTreeNode {
  return { leaf: { level, behavior, action, confidence, traits: traits.split(' ') } };
}

/** Compiles customizable behavioral thresholds into a binary decision tree. */
export function compileThresholdsToTree(t: DecisionThresholds = {}): DecisionTreeNode {
  const dwellFast = t.dwellFastMs ?? 1500;
  const dwellSlow = t.dwellSlowMs ?? 15000;
  const skipHigh = t.skipRateHigh ?? 0.4;
  const backHigh = t.backRateHigh ?? 0.2;
  const rageMin = t.rageClickThreshold ?? 2;
  const hesitationMin = t.hesitationThreshold ?? 2;
  const idleMin = t.idleThreshold ?? 2;
  const tabMin = t.tabHiddenThreshold ?? 2;
  const velExpert = t.velocityExpert ?? 5;

  const rushingLeaf = leaf(
    'advanced',
    'rushing',
    'offer_skip_to_end',
    0.78,
    'fast-mover skip-happy',
  );
  const confusedRageLeaf = leaf(
    'beginner',
    'confused',
    'show_detailed_explanation',
    0.8,
    'frustrated',
  );
  const confusedBackLeaf = leaf(
    'beginner',
    'confused',
    'add_sub_step',
    0.75,
    'slow-reader back-navigator',
  );
  const stuckLeaf = leaf('beginner', 'stuck', 'show_hint', 0.74, 'needs-help');
  const distractedLeaf = leaf(
    'intermediate',
    'distracted',
    'pause_and_welcome_back',
    0.7,
    'tab-switcher',
  );
  const expertLeaf = leaf('advanced', 'expert', 'skip_basics', 0.82, 'power-user');
  const engagedLeaf = leaf('intermediate', 'engaged', 'continue', 0.75, 'attentive');

  return {
    feature: 'rageClicks',
    op: '>=',
    threshold: rageMin,
    trueBranch: confusedRageLeaf,
    falseBranch: {
      feature: 'tabHiddenCount',
      op: '>=',
      threshold: tabMin,
      trueBranch: distractedLeaf,
      falseBranch: {
        feature: 'avgDwellTime',
        op: '<',
        threshold: dwellFast,
        trueBranch: {
          feature: 'skipRate',
          op: '>=',
          threshold: skipHigh,
          trueBranch: rushingLeaf,
          falseBranch: expertLeaf,
        },
        falseBranch: {
          feature: 'backRate',
          op: '>=',
          threshold: backHigh,
          trueBranch: confusedBackLeaf,
          falseBranch: {
            feature: 'hesitationCount',
            op: '>=',
            threshold: hesitationMin,
            trueBranch: stuckLeaf,
            falseBranch: {
              feature: 'idleCount',
              op: '>=',
              threshold: idleMin,
              trueBranch: {
                feature: 'avgDwellTime',
                op: '>',
                threshold: dwellSlow,
                trueBranch: stuckLeaf,
                falseBranch: distractedLeaf,
              },
              falseBranch: {
                feature: 'progressVelocity',
                op: '>=',
                threshold: velExpert,
                trueBranch: expertLeaf,
                falseBranch: engagedLeaf,
              },
            },
          },
        },
      },
    },
  };
}

export const DEFAULT_DECISION_TREE: DecisionTreeNode = /* @__PURE__ */ compileThresholdsToTree();

function hashUnit(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

/** Deterministic A/B selector across decision-tree variants. */
export function selectDecisionTreeVariant(
  variants: readonly DecisionTreeVariant[],
  userKey: string,
): DecisionTreeVariant {
  if (variants.length === 0) {
    return { id: 'default', weight: 1, tree: DEFAULT_DECISION_TREE };
  }
  const total = variants.reduce((s, v) => s + Math.max(0, v.weight), 0);
  if (total <= 0) return variants[0]!;
  let r = hashUnit(userKey) * total;
  for (const v of variants) {
    r -= Math.max(0, v.weight);
    if (r <= 0) return v;
  }
  return variants[variants.length - 1]!;
}
