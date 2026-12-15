import type { StepConfig, WalkLoomConfig } from '@walkloom/core';
import type { TranslationSet } from '@walkloom/core/i18n';
import type { AIProvider } from '../providers';
import { fnv1aHash } from '../semantic-targeting';

const RTL_PREFIXES = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'yi']);

export type TranslationStatus = 'machine' | 'reviewed' | 'approved';
export type GrammaticalGender = 'masculine' | 'feminine' | 'neutral';

export interface GlossaryEntry {
  term: string;
  /** Locale -> preferred translation (ignored when `doNotTranslate` is true). */
  translations?: Record<string, string>;
  /** Preserve the source term verbatim across all languages (e.g. brand names). */
  doNotTranslate?: boolean;
  caseSensitive?: boolean;
  notes?: string;
}

export interface TranslationMemoryEntry {
  key: string;
  source: string;
  target: string;
  locale: string;
  context?: string;
  gender?: GrammaticalGender;
  pluralForms?: Record<string, string>;
  status: TranslationStatus;
  reviewer?: string;
  updatedAt: number;
}

export interface TranslateOptions {
  appContext?: string;
  gender?: GrammaticalGender;
  /** Generate CLDR plural forms (`one`, `other`, …) when translating strings with counts. */
  pluralize?: boolean;
  /** Concurrent translation calls (default 4). */
  concurrency?: number;
}

export interface LocalizedTourBundle {
  locales: string[];
  tours: Record<string, WalkLoomConfig>;
  translations: Record<string, TranslationSet>;
  stats: {
    totalStrings: number;
    tmHits: number;
    generated: number;
    glossaryViolations: number;
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str: string): string {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function isRtlLocale(locale: string): boolean {
  const prefix = locale.split('-')[0]?.toLowerCase() ?? '';
  return RTL_PREFIXES.has(prefix);
}

/**
 * Glossary manager: matches domain terms with word boundaries (longest-first)
 * so only relevant rules enter LLM prompts, and verifies `doNotTranslate` invariants.
 */
export class Glossary {
  private readonly entries = new Map<string, GlossaryEntry>();
  private compiledPattern: RegExp | null = null;
  private termLookup = new Map<string, GlossaryEntry>();

  constructor(entries: GlossaryEntry[] = []) {
    for (const e of entries) this.add(e);
  }

  add(entry: GlossaryEntry): void {
    this.entries.set(entry.term, entry);
    this.compiledPattern = null;
  }

  remove(term: string): void {
    this.entries.delete(term);
    this.compiledPattern = null;
  }

  list(): GlossaryEntry[] {
    return Array.from(this.entries.values());
  }

  findMatches(text: string): GlossaryEntry[] {
    if (this.entries.size === 0 || !text) return [];
    this.ensureCompiled();
    if (!this.compiledPattern) return [];

    const seen = new Set<GlossaryEntry>();
    this.compiledPattern.lastIndex = 0;
    for (const m of text.matchAll(this.compiledPattern)) {
      const raw = m[2] ?? '';
      const entry = this.termLookup.get(raw) ?? this.termLookup.get(raw.toLowerCase());
      if (entry && (!entry.caseSensitive || entry.term === raw)) {
        seen.add(entry);
      }
    }
    return Array.from(seen);
  }

  formatPromptHints(sourceText: string, targetLocale: string): string | undefined {
    const matches = this.findMatches(sourceText);
    if (matches.length === 0) return undefined;
    const rules = matches.map((e) => {
      if (e.doNotTranslate) return `Keep "${e.term}" untranslated`;
      const tr = e.translations?.[targetLocale];
      return tr ? `Translate "${e.term}" as "${tr}"` : `Domain term: "${e.term}"`;
    });
    return `Glossary: ${rules.join('; ')}`;
  }

  /** Checks whether protected terms appear cleanly in `translatedText`. */
  verify(sourceText: string, translatedText: string, targetLocale: string): string[] {
    const violations: string[] = [];
    for (const entry of this.findMatches(sourceText)) {
      if (entry.doNotTranslate && !translatedText.includes(entry.term)) {
        violations.push(`Protected term "${entry.term}" missing in ${targetLocale} translation`);
      }
      const required = entry.translations?.[targetLocale];
      if (required && !translatedText.toLowerCase().includes(required.toLowerCase())) {
        violations.push(
          `Expected glossary term "${required}" for "${entry.term}" in ${targetLocale}`,
        );
      }
    }
    return violations;
  }

  private ensureCompiled(): void {
    if (this.compiledPattern) return;
    const sorted = Array.from(this.entries.values()).sort((a, b) => b.term.length - a.term.length);
    this.termLookup.clear();
    for (const e of sorted) {
      this.termLookup.set(e.term, e);
      if (!e.caseSensitive) this.termLookup.set(e.term.toLowerCase(), e);
    }
    if (sorted.length === 0) return;
    const body = sorted.map((e) => escapeRegExp(e.term)).join('|');
    // Unicode-aware term boundaries: `\b` is ASCII-only and never matches after
    // terms ending in punctuation ("C++", "Node.js"). No lookbehind (older Safari).
    this.compiledPattern = new RegExp(`(^|[^\\p{L}\\p{N}_])(${body})(?![\\p{L}\\p{N}_])`, 'giu');
  }
}

function tokenizeNormalized(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
}

/**
 * Content-hashed O(1) translation memory with normalized Jaccard fuzzy lookup,
 * review status tracking, and XLIFF 1.2 / JSON import-export.
 */
export class TranslationMemory {
  private readonly entries = new Map<string, TranslationMemoryEntry>();
  /** Memoized source tokens per entry so fuzzy lookups don't re-tokenize the whole TM. */
  private readonly tokenCache = new WeakMap<
    TranslationMemoryEntry,
    { source: string; tokens: Set<string> }
  >();

  private tokensOf(entry: TranslationMemoryEntry): Set<string> {
    const hit = this.tokenCache.get(entry);
    if (hit && hit.source === entry.source) return hit.tokens;
    const tokens = tokenizeNormalized(entry.source);
    this.tokenCache.set(entry, { source: entry.source, tokens });
    return tokens;
  }

  static makeKey(
    source: string,
    locale: string,
    context?: string,
    gender?: GrammaticalGender,
  ): string {
    return fnv1aHash(`${locale}|${gender ?? ''}|${context ?? ''}|${source}`);
  }

  get(
    source: string,
    locale: string,
    context?: string,
    gender?: GrammaticalGender,
  ): TranslationMemoryEntry | null {
    const key = TranslationMemory.makeKey(source, locale, context, gender);
    return this.entries.get(key) ?? null;
  }

  set(entry: Omit<TranslationMemoryEntry, 'key' | 'updatedAt'>): TranslationMemoryEntry {
    const key = TranslationMemory.makeKey(entry.source, entry.locale, entry.context, entry.gender);
    const full: TranslationMemoryEntry = { ...entry, key, updatedAt: Date.now() };
    this.entries.set(key, full);
    return full;
  }

  /** Finds a close match in the same locale above `minSimilarity` (0–1). */
  findFuzzy(
    source: string,
    locale: string,
    minSimilarity = 0.8,
  ): { entry: TranslationMemoryEntry; similarity: number } | null {
    const srcTokens = tokenizeNormalized(source);
    if (srcTokens.size === 0) return null;

    let best: { entry: TranslationMemoryEntry; similarity: number } | null = null;
    for (const entry of this.entries.values()) {
      if (entry.locale !== locale) continue;
      const candTokens = this.tokensOf(entry);
      if (candTokens.size === 0) continue;

      const maxLen = Math.max(srcTokens.size, candTokens.size);
      const minLen = Math.min(srcTokens.size, candTokens.size);
      if (minLen / maxLen < minSimilarity) continue; // fast upper bound prune

      let intersection = 0;
      for (const tok of srcTokens) {
        if (candTokens.has(tok)) intersection++;
      }
      const union = srcTokens.size + candTokens.size - intersection;
      const sim = union > 0 ? intersection / union : 0;
      if (sim >= minSimilarity && (!best || sim > best.similarity)) {
        best = { entry, similarity: Number(sim.toFixed(4)) };
      }
    }
    return best;
  }

  approve(key: string, reviewer = 'reviewer'): TranslationMemoryEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.status = 'approved';
    entry.reviewer = reviewer;
    entry.updatedAt = Date.now();
    return entry;
  }

  updateTarget(
    key: string,
    target: string,
    status: TranslationStatus = 'reviewed',
    reviewer = 'translator',
  ): TranslationMemoryEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.target = target;
    entry.status = status;
    entry.reviewer = reviewer;
    entry.updatedAt = Date.now();
    return entry;
  }

  list(locale?: string, status?: TranslationStatus): TranslationMemoryEntry[] {
    const out: TranslationMemoryEntry[] = [];
    for (const e of this.entries.values()) {
      if (locale && e.locale !== locale) continue;
      if (status && e.status !== status) continue;
      out.push(e);
    }
    return out;
  }

  get size(): number {
    return this.entries.size;
  }

  exportJSON(): TranslationMemoryEntry[] {
    return Array.from(this.entries.values());
  }

  static importJSON(rows: TranslationMemoryEntry[]): TranslationMemory {
    const tm = new TranslationMemory();
    for (const row of rows) {
      tm.entries.set(row.key, { ...row });
    }
    return tm;
  }

  /** Exports entries for `targetLocale` as standard XLIFF 1.2 XML for CAT tools. */
  exportXLIFF(targetLocale: string, sourceLocale = 'en'): string {
    const units = this.list(targetLocale)
      .map((e) => {
        const state =
          e.status === 'approved'
            ? 'final'
            : e.status === 'reviewed'
              ? 'translated'
              : 'needs-review-translation';
        const note = e.context ? `\n        <note>${escapeXml(e.context)}</note>` : '';
        return (
          `      <trans-unit id="${escapeXml(e.key)}">\n` +
          `        <source>${escapeXml(e.source)}</source>\n` +
          `        <target state="${state}">${escapeXml(e.target)}</target>${note}\n` +
          `      </trans-unit>`
        );
      })
      .join('\n');

    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n` +
      `  <file source-language="${escapeXml(sourceLocale)}" target-language="${escapeXml(targetLocale)}" datatype="plaintext">\n` +
      `    <body>\n${units}\n    </body>\n` +
      `  </file>\n` +
      `</xliff>\n`
    );
  }

  /** Imports reviewed translations from an XLIFF 1.2 document. */
  importXLIFF(xml: string, reviewer = 'translator'): number {
    const targetLangMatch = /target-language=["']([^"']+)["']/.exec(xml);
    const locale = targetLangMatch?.[1] ?? 'en';
    const unitRe = /<trans-unit\b([^>]*)>([\s\S]*?)<\/trans-unit>/g;
    let count = 0;

    for (const match of xml.matchAll(unitRe)) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      const id = /id=["']([^"']+)["']/.exec(attrs)?.[1];
      const source = /<source>([\s\S]*?)<\/source>/.exec(body)?.[1];
      const targetMatch = /<target([^>]*)>([\s\S]*?)<\/target>/.exec(body);
      if (!source || !targetMatch) continue;

      const stateAttr = /state=["']([^"']+)["']/.exec(targetMatch[1] ?? '')?.[1];
      const status: TranslationStatus =
        stateAttr === 'final' ? 'approved' : stateAttr === 'translated' ? 'reviewed' : 'machine';
      const src = unescapeXml(source.trim());
      const tgt = unescapeXml((targetMatch[2] ?? '').trim());
      const key = id ?? TranslationMemory.makeKey(src, locale);
      const existing = this.entries.get(key);
      this.entries.set(key, {
        key,
        source: src,
        target: tgt,
        locale: existing?.locale ?? locale,
        context: existing?.context,
        gender: existing?.gender,
        status,
        reviewer,
        updatedAt: Date.now(),
      });
      count++;
    }
    return count;
  }
}

function getPluralCategories(locale: string): string[] {
  try {
    return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  } catch {
    return ['one', 'other'];
  }
}

/**
 * Context-aware tour translator with Glossary enforcement, TranslationMemory
 * deduplication, pluralization/gender support, and `@walkloom/core/i18n` bundle output.
 */
export class TourTranslator {
  readonly tm: TranslationMemory;
  readonly glossary: Glossary;

  constructor(
    private readonly provider: AIProvider,
    options: { tm?: TranslationMemory; glossary?: Glossary } = {},
  ) {
    this.tm = options.tm ?? new TranslationMemory();
    this.glossary = options.glossary ?? new Glossary();
  }

  async translateString(
    source: string,
    targetLocale: string,
    options: { context?: string; gender?: GrammaticalGender; pluralize?: boolean } = {},
  ): Promise<{
    text: string;
    fromMemory: boolean;
    violations: string[];
    pluralForms?: Record<string, string>;
  }> {
    const cached = this.tm.get(source, targetLocale, options.context, options.gender);
    if (cached) {
      return {
        text: cached.target,
        fromMemory: true,
        violations: this.glossary.verify(source, cached.target, targetLocale),
        pluralForms: cached.pluralForms,
      };
    }

    const glossaryHint = this.glossary.formatPromptHints(source, targetLocale);
    const pluralCats = options.pluralize ? getPluralCategories(targetLocale) : undefined;
    const contextParts = [
      `Translate faithfully to ${targetLocale} for a software product tour UI.`,
      options.context ? `Context: ${options.context}` : undefined,
      options.gender ? `Audience grammatical gender: ${options.gender}` : undefined,
      pluralCats
        ? `Include CLDR plural variants (${pluralCats.join(', ')}) as JSON inside cta if numeric.`
        : undefined,
      glossaryHint,
    ]
      .filter(Boolean)
      .join(' ');

    const res = await this.provider.generateContent({
      stepTitle: contextParts,
      elementDescription: source,
      language: targetLocale,
    });

    const translated = (res.content || res.title || source).trim();
    let pluralForms: Record<string, string> | undefined;
    if (options.pluralize && res.cta) {
      try {
        const parsed = JSON.parse(res.cta) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          pluralForms = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string') pluralForms[k] = v;
          }
        }
      } catch {
        /* ignore non-JSON cta */
      }
    }

    this.tm.set({
      source,
      target: translated,
      locale: targetLocale,
      context: options.context,
      gender: options.gender,
      pluralForms,
      status: 'machine',
    });

    return {
      text: translated,
      fromMemory: false,
      violations: this.glossary.verify(source, translated, targetLocale),
      pluralForms,
    };
  }

  async translateStep(
    step: StepConfig,
    targetLocale: string,
    options: TranslateOptions = {},
  ): Promise<{ step: StepConfig; tmHits: number; generated: number; violations: number }> {
    let tmHits = 0;
    let generated = 0;
    let violations = 0;

    const targetDesc =
      typeof step.target === 'string'
        ? `target ${step.target}`
        : (step.target?.aiTarget ?? step.target?.text ?? step.target?.selector ?? 'UI step');
    const ctx = [
      options.appContext,
      `Step type: ${step.type ?? 'tooltip'}`,
      `Element: ${targetDesc}`,
    ]
      .filter(Boolean)
      .join('; ');

    const tr = async (val: string | undefined, field: string): Promise<string | undefined> => {
      if (!val) return val;
      const out = await this.translateString(val, targetLocale, {
        context: `${ctx}; field=${field}`,
        gender: options.gender,
      });
      if (out.fromMemory) tmHits++;
      else generated++;
      violations += out.violations.length;
      return out.text;
    };

    const [title, content, nextLabel, prevLabel, skipLabel] = await Promise.all([
      tr(step.title, 'title'),
      tr(step.content, 'content'),
      tr(step.nextLabel, 'nextLabel'),
      tr(step.prevLabel, 'prevLabel'),
      tr(step.skipLabel, 'skipLabel'),
    ]);

    return {
      step: {
        ...step,
        ...(title !== undefined ? { title } : {}),
        ...(content !== undefined ? { content } : {}),
        ...(nextLabel !== undefined ? { nextLabel } : {}),
        ...(prevLabel !== undefined ? { prevLabel } : {}),
        ...(skipLabel !== undefined ? { skipLabel } : {}),
      },
      tmHits,
      generated,
      violations,
    };
  }

  async translateTour(
    tour: WalkLoomConfig,
    targetLocales: string[],
    options: TranslateOptions = {},
  ): Promise<LocalizedTourBundle> {
    const tours: Record<string, WalkLoomConfig> = {};
    const translations: Record<string, TranslationSet> = {};
    const stats = { totalStrings: 0, tmHits: 0, generated: 0, glossaryViolations: 0 };
    const concurrency = options.concurrency ?? 4;

    for (const locale of targetLocales) {
      const translatedSteps = new Array<StepConfig>(tour.steps.length);
      let next = 0;
      const worker = async () => {
        while (next < tour.steps.length) {
          const i = next++;
          const res = await this.translateStep(tour.steps[i]!, locale, options);
          translatedSteps[i] = res.step;
          stats.tmHits += res.tmHits;
          stats.generated += res.generated;
          stats.glossaryViolations += res.violations;
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, tour.steps.length) }, worker));

      const i18nSet: TranslationSet = {};
      translatedSteps.forEach((s, idx) => {
        const key = s.id ?? `step-${idx}`;
        const entry: Record<string, string> = {};
        if (s.title) {
          entry['title'] = s.title;
          stats.totalStrings++;
        }
        if (s.content) {
          entry['content'] = s.content;
          stats.totalStrings++;
        }
        if (Object.keys(entry).length > 0) i18nSet[key] = entry;
      });

      translations[locale] = i18nSet;
      tours[locale] = {
        ...tour,
        steps: translatedSteps,
        locale: {
          ...tour.locale,
          language: locale,
          // Direction follows the target locale, not the source tour's setting.
          rtl: isRtlLocale(locale),
        },
      };
    }

    return { locales: [...targetLocales], tours, translations, stats };
  }
}
