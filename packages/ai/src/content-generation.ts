import type { AIProvider, ContentContext, GeneratedContent, UserClassification } from './providers';

export type ContentLength = 'short' | 'medium' | 'detailed';
export type ContentFormat = 'text' | 'markdown';

const LENGTH_BUDGETS: Record<ContentLength, { title: number; content: number }> = {
  short: { title: 4, content: 12 },
  medium: { title: 6, content: 30 },
  detailed: { title: 8, content: 60 },
};

export interface StepContentConfig {
  elementDescription?: string;
  elementTag?: string;
  elementText?: string;
  pageTitle?: string;
  pageUrl?: string;
  stepTitle?: string;
  userRole?: string;
  tone?: ContentContext['tone'];
  language?: string;
  length?: ContentLength;
  format?: ContentFormat;
  maxTitleWords?: number;
  maxContentWords?: number;
}

export interface ContentTemplate {
  titleTemplate?: string;
  contentTemplate: string;
  defaults?: Record<string, string>;
}

function clampWords(text: string, maxWords: number | undefined): string {
  if (!maxWords || maxWords <= 0) return text.trim();
  const words = text.trim().split(/\s+/);
  if (words.length <= maxWords) return text.trim();
  const sliced = words
    .slice(0, maxWords)
    .join(' ')
    .replace(/[,;:\-]+$/, '');
  return /[.!?]$/.test(sliced) ? sliced : `${sliced}…`;
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .trim();
}

function interpolateTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => values[k] ?? k);
}

function buildContext(
  config: StepContentConfig,
  defaultTone: ContentContext['tone'],
  defaultLanguage: string,
): {
  context: ContentContext;
  maxTitle: number | undefined;
  maxContent: number | undefined;
} {
  const budget = config.length ? LENGTH_BUDGETS[config.length] : undefined;
  const maxTitle = config.maxTitleWords ?? budget?.title;
  const maxContent = config.maxContentWords ?? budget?.content;

  const hints: string[] = [];
  if (config.stepTitle) hints.push(config.stepTitle);
  if (config.format === 'markdown') {
    hints.push('Format content using concise Markdown (bold UI labels, inline code).');
  } else if (config.format === 'text') {
    hints.push('Plain text only; do not use Markdown formatting.');
  }
  if (maxTitle || maxContent) {
    hints.push(
      `Length limits: title max ${maxTitle ?? 6} words, content max ${maxContent ?? 30} words.`,
    );
  }

  const context: ContentContext = {
    stepTitle: hints.length > 0 ? hints.join(' | ') : undefined,
    elementDescription: config.elementDescription,
    elementTag: config.elementTag,
    elementText: config.elementText,
    pageTitle: config.pageTitle,
    pageUrl: config.pageUrl,
    userRole: config.userRole,
    tone: config.tone ?? defaultTone,
    language: config.language ?? defaultLanguage,
  };

  return { context, maxTitle, maxContent };
}

function applyPostProcess(
  raw: GeneratedContent,
  config: StepContentConfig,
  maxTitle: number | undefined,
  maxContent: number | undefined,
): GeneratedContent {
  const title = clampWords(
    config.format === 'text' ? stripMarkdown(raw.title) : raw.title,
    maxTitle,
  );
  const content = clampWords(
    config.format === 'text' ? stripMarkdown(raw.content) : raw.content,
    maxContent,
  );
  return {
    title,
    content,
    ...(raw.cta ? { cta: raw.cta } : {}),
  };
}

export class ContentGenerator {
  private provider: AIProvider;
  private defaultTone: ContentContext['tone'];
  private defaultLanguage: string;

  constructor(
    provider: AIProvider,
    options?: { tone?: ContentContext['tone']; language?: string },
  ) {
    this.provider = provider;
    this.defaultTone = options?.tone ?? 'friendly';
    this.defaultLanguage = options?.language ?? 'en';
  }

  async generateStepContent(config: StepContentConfig): Promise<GeneratedContent> {
    const { context, maxTitle, maxContent } = buildContext(
      config,
      this.defaultTone,
      this.defaultLanguage,
    );
    const raw = await this.provider.generateContent(context);
    return applyPostProcess(raw, config, maxTitle, maxContent);
  }

  /**
   * Streaming variant of `generateStepContent`. `onText` receives partial text
   * deltas while the model is running (useful for live previews in tour-builder
   * UIs). Falls back to a non-streaming call when the provider doesn't support
   * streaming.
   */
  async streamStepContent(
    config: StepContentConfig,
    onText: (delta: string) => void,
  ): Promise<GeneratedContent> {
    const { context, maxTitle, maxContent } = buildContext(
      config,
      this.defaultTone,
      this.defaultLanguage,
    );
    if (this.provider.generateContentStream) {
      const raw = await this.provider.generateContentStream(context, onText);
      return applyPostProcess(raw, config, maxTitle, maxContent);
    }
    // Fallback: generate without streaming, fire onText once with the full content.
    const raw = await this.provider.generateContent(context);
    const result = applyPostProcess(raw, config, maxTitle, maxContent);
    onText(result.content);
    return result;
  }

  /**
   * Generates content for many steps with bounded concurrency (default 4), so
   * large tours don't trip provider rate limits. Results keep input order.
   */
  async generateBatch(configs: StepContentConfig[], concurrency = 4): Promise<GeneratedContent[]> {
    const results = new Array<GeneratedContent>(configs.length);
    let next = 0;
    const worker = async () => {
      while (next < configs.length) {
        const i = next++;
        results[i] = await this.generateStepContent(configs[i]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, configs.length) }, worker));
    return results;
  }

  /**
   * Fills `{{slot}}` placeholders in `template` using AI context while
   * preserving the exact template structure and brand phrasing.
   */
  async generateFromTemplate(
    template: ContentTemplate,
    config: StepContentConfig,
  ): Promise<GeneratedContent> {
    const slots = new Set<string>();
    const combined = `${template.titleTemplate ?? ''} ${template.contentTemplate}`;
    for (const match of combined.matchAll(/\{\{(\w+)\}\}/g)) {
      if (match[1]) slots.add(match[1]);
    }

    const slotList = Array.from(slots);
    const generated = await this.generateStepContent({
      ...config,
      stepTitle:
        slotList.length > 0
          ? `Fill slots [${slotList.join(', ')}] as JSON in content, or concise phrases. ${config.stepTitle ?? ''}`
          : config.stepTitle,
    });

    const values: Record<string, string> = {
      ...template.defaults,
      title: generated.title,
      content: generated.content,
      cta: generated.cta ?? '',
      element: config.elementText ?? config.elementDescription ?? 'this control',
    };

    // If the provider returned a JSON map inside `content` for custom slots, merge it.
    try {
      const parsed = JSON.parse(generated.content) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') values[k] = v;
        }
      }
    } catch {
      for (const slot of slotList) {
        if (!(slot in values)) values[slot] = generated.content;
      }
    }

    return {
      title: template.titleTemplate
        ? interpolateTemplate(template.titleTemplate, values)
        : generated.title,
      content: interpolateTemplate(template.contentTemplate, values),
      ...(generated.cta ? { cta: generated.cta } : {}),
    };
  }

  async localizeContent(content: GeneratedContent, language: string): Promise<GeneratedContent> {
    return this.provider.generateContent({
      stepTitle: `Translate to ${language}: ${content.title}`,
      elementDescription: `Translate to ${language}: ${content.content}`,
      tone: this.defaultTone,
      language,
    });
  }

  async adaptContentForUser(
    content: GeneratedContent,
    classification: UserClassification,
  ): Promise<GeneratedContent> {
    let tone: ContentContext['tone'] = this.defaultTone;
    let instruction = '';

    switch (classification.level) {
      case 'beginner':
        tone = 'friendly';
        instruction =
          'Make this simpler and more encouraging. Add context about why this step matters.';
        break;
      case 'intermediate':
        tone = 'professional';
        instruction = 'Keep this concise but informative.';
        break;
      case 'advanced':
        tone = 'technical';
        instruction = 'Make this brief. Skip obvious explanations, focus on non-obvious tips.';
        break;
    }

    if (classification.behavior === 'confused') {
      instruction += ' The user seems confused — be extra clear and add more detail.';
    } else if (classification.behavior === 'rushing') {
      instruction += ' The user is moving fast — make it as short as possible.';
    }

    return this.provider.generateContent({
      stepTitle: `${instruction}\n\nOriginal title: ${content.title}`,
      elementDescription: `Original content: ${content.content}`,
      tone,
    });
  }

  async enrichFromElement(element: HTMLElement): Promise<Partial<StepContentConfig>> {
    return {
      elementTag: element.tagName.toLowerCase(),
      elementText: element.textContent?.trim().slice(0, 100),
      elementDescription: describeElement(element),
    };
  }
}

function describeElement(el: HTMLElement): string {
  const parts: string[] = [];
  parts.push(el.tagName.toLowerCase());

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) parts.push(`labeled "${ariaLabel}"`);

  const text = el.textContent?.trim();
  if (text && text.length < 50) parts.push(`with text "${text}"`);

  const role = el.getAttribute('role');
  if (role) parts.push(`role=${role}`);

  if (el.id) parts.push(`id="${el.id}"`);

  const parent = el.parentElement;
  if (parent) {
    const parentClass = parent.className?.split?.(/\s+/)?.[0];
    if (parentClass) parts.push(`inside .${parentClass}`);
  }

  return parts.join(' ');
}
