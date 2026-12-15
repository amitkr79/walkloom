import type { StepConfig } from '@walkloom/core';
import type { AIProvider, GeneratedTourStep } from './providers';
import { serializeDOM } from './semantic-targeting';

export interface BuildTourOptions {
  /** Element to scan (default: document.body). */
  root?: HTMLElement;
}

/** @internal Converts a drafted step, dropping it when `root` lacks its selector. */
export function toStepConfig(step: GeneratedTourStep, root?: HTMLElement): StepConfig | null {
  if (!step.selector) return { type: 'modal', title: step.title, content: step.content };
  if (root) {
    let exists = false;
    try {
      exists = root.querySelector(step.selector) !== null;
    } catch {
      return null;
    }
    if (!exists) return null;
  }
  return {
    target: { selector: step.selector },
    title: step.title,
    content: step.content,
    ...(step.placement ? { placement: step.placement } : {}),
  };
}

/**
 * Drafts a tour from a plain-language request, e.g.
 * `buildTourFromPrompt(provider, 'Show new users how to create a project')`.
 *
 * Steps whose selector doesn't match the current page are dropped, so the
 * result is always runnable.
 */
export async function buildTourFromPrompt(
  provider: AIProvider,
  prompt: string,
  options: BuildTourOptions = {},
): Promise<StepConfig[]> {
  if (!provider.generateTour) {
    throw new Error(
      `[WalkLoom AI] The "${provider.name}" provider does not support tour generation.`,
    );
  }
  const root = options.root ?? document.body;
  const drafted = await provider.generateTour(prompt, serializeDOM(root));

  return drafted.flatMap((step): StepConfig[] => {
    const built = toStepConfig(step, root);
    return built ? [built] : [];
  });
}
