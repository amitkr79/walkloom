export type TranslationSet = Record<string, string | Record<string, string>>;

export interface I18nConfig {
  defaultLocale: string;
  fallbackLocale?: string;
  translations: Record<string, TranslationSet>;
  detectLocale?: boolean;
  onLocaleChange?: (locale: string) => void;
}

const RTL_LOCALES = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'yi']);

export const DEFAULT_TRANSLATIONS: TranslationSet = {
  'buttons.next': 'Next',
  'buttons.prev': 'Previous',
  'buttons.skip': 'Skip',
  'buttons.done': 'Done',
  'buttons.close': 'Close',
  'progress.of': '{{current}} of {{total}}',
  'progress.completed': 'Tour completed!',
  'progress.skipped': 'Tour skipped',
  'a11y.stepAnnounce': 'Step {{current}} of {{total}}: {{title}}',
  'a11y.tourStart': 'Tour started',
  'a11y.tourEnd': 'Tour ended',
};

export class I18nManager {
  private config: I18nConfig;
  private currentLocale: string;

  constructor(config: I18nConfig) {
    this.config = config;

    if (config.detectLocale) {
      const detected = this.detectBrowserLocale();
      this.currentLocale = detected ?? config.defaultLocale;
    } else {
      this.currentLocale = config.defaultLocale;
    }

    if (!config.translations[config.defaultLocale]) {
      config.translations[config.defaultLocale] = {};
    }
  }

  get locale(): string {
    return this.currentLocale;
  }

  set locale(value: string) {
    if (value === this.currentLocale) return;
    this.currentLocale = value;
    this.config.onLocaleChange?.(value);
  }

  t(key: string, params?: Record<string, string | number>): string {
    let value = this.resolveKey(key, this.currentLocale);

    if (value === undefined && this.config.fallbackLocale) {
      value = this.resolveKey(key, this.config.fallbackLocale);
    }

    if (value === undefined) {
      value = this.resolveKey(key, this.config.defaultLocale);
    }

    if (value === undefined) return key;

    if (params) {
      return this.interpolate(value, params);
    }

    return value;
  }

  hasTranslation(key: string, locale?: string): boolean {
    const loc = locale ?? this.currentLocale;
    return this.resolveKey(key, loc) !== undefined;
  }

  addTranslations(locale: string, translations: TranslationSet): void {
    const existing = this.config.translations[locale];
    if (existing) {
      Object.assign(existing, translations);
    } else {
      this.config.translations[locale] = { ...translations };
    }
  }

  removeLocale(locale: string): void {
    if (locale === this.config.defaultLocale) return;
    delete this.config.translations[locale];
  }

  getAvailableLocales(): string[] {
    return Object.keys(this.config.translations);
  }

  detectBrowserLocale(): string | null {
    if (typeof navigator === 'undefined') return null;

    const available = this.getAvailableLocales();
    const languages = navigator.languages ?? [navigator.language];

    for (const lang of languages) {
      if (available.includes(lang)) return lang;
    }

    for (const lang of languages) {
      const prefix = lang.split('-')[0];
      if (prefix) {
        const match = available.find((a) => a === prefix || a.startsWith(prefix + '-'));
        if (match) return match;
      }
    }

    return null;
  }

  pluralize(key: string, count: number, params?: Record<string, string | number>): string {
    const rules = new Intl.PluralRules(this.currentLocale);
    const category = rules.select(count);

    const pluralKey = `${key}_${category}`;
    const allParams = { count, ...params };

    if (this.hasTranslation(pluralKey)) {
      return this.t(pluralKey, allParams);
    }

    const otherKey = `${key}_other`;
    if (this.hasTranslation(otherKey)) {
      return this.t(otherKey, allParams);
    }

    return this.t(key, allParams);
  }

  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.currentLocale, options).format(value);
  }

  formatDate(date: Date, options?: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(this.currentLocale, options).format(date);
  }

  dir(): 'ltr' | 'rtl' {
    const prefix = this.currentLocale.split('-')[0];
    return prefix && RTL_LOCALES.has(prefix) ? 'rtl' : 'ltr';
  }

  private resolveKey(key: string, locale: string): string | undefined {
    const translations = this.config.translations[locale];
    if (!translations) return undefined;

    const direct = translations[key];
    if (typeof direct === 'string') return direct;

    const parts = key.split('.');
    let current: unknown = translations;

    for (const part of parts) {
      if (current === null || current === undefined || typeof current !== 'object') {
        return undefined;
      }
      current = (current as Record<string, unknown>)[part];
    }

    return typeof current === 'string' ? current : undefined;
  }

  private interpolate(template: string, params: Record<string, string | number>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, paramKey: string) => {
      const val = params[paramKey];
      return val !== undefined ? String(val) : `{{${paramKey}}}`;
    });
  }
}
