import { describe, it, expect, vi } from 'vitest';
import { I18nManager, DEFAULT_TRANSLATIONS } from '../i18n';

describe('I18nManager', () => {
  const baseConfig = () => ({
    defaultLocale: 'en',
    translations: {
      en: {
        'buttons.next': 'Next',
        'buttons.prev': 'Previous',
        greeting: 'Hello, {{name}}!',
        nested: {
          deep: 'Deep value',
        },
      },
      fr: {
        'buttons.next': 'Suivant',
        'buttons.prev': 'Précédent',
        greeting: 'Bonjour, {{name}} !',
      },
      ar: {
        'buttons.next': 'التالي',
      },
    },
  });

  it('translates keys for default locale', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.t('buttons.next')).toBe('Next');
  });

  it('switches locale', () => {
    const onChange = vi.fn();
    const i18n = new I18nManager({ ...baseConfig(), onLocaleChange: onChange });
    i18n.locale = 'fr';
    expect(i18n.locale).toBe('fr');
    expect(i18n.t('buttons.next')).toBe('Suivant');
    expect(onChange).toHaveBeenCalledWith('fr');
  });

  it('falls back to default locale for missing keys', () => {
    const i18n = new I18nManager(baseConfig());
    i18n.locale = 'fr';
    expect(i18n.t('nested.deep')).toBe('Deep value');
  });

  it('returns key when no translation found', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.t('nonexistent.key')).toBe('nonexistent.key');
  });

  it('interpolates parameters', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.t('greeting', { name: 'World' })).toBe('Hello, World!');
  });

  it('resolves nested translations via dot notation', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.t('nested.deep')).toBe('Deep value');
  });

  it('checks translation existence', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.hasTranslation('buttons.next')).toBe(true);
    expect(i18n.hasTranslation('buttons.next', 'fr')).toBe(true);
    expect(i18n.hasTranslation('nonexistent')).toBe(false);
  });

  it('adds translations dynamically', () => {
    const i18n = new I18nManager(baseConfig());
    i18n.addTranslations('de', { 'buttons.next': 'Weiter' });
    expect(i18n.getAvailableLocales()).toContain('de');
    i18n.locale = 'de';
    expect(i18n.t('buttons.next')).toBe('Weiter');
  });

  it('removes locale', () => {
    const i18n = new I18nManager(baseConfig());
    i18n.removeLocale('fr');
    expect(i18n.getAvailableLocales()).not.toContain('fr');
  });

  it('refuses to remove default locale', () => {
    const i18n = new I18nManager(baseConfig());
    i18n.removeLocale('en');
    expect(i18n.getAvailableLocales()).toContain('en');
  });

  it('detects RTL direction', () => {
    const i18n = new I18nManager(baseConfig());
    expect(i18n.dir()).toBe('ltr');
    i18n.locale = 'ar';
    expect(i18n.dir()).toBe('rtl');
  });

  it('formats numbers locale-aware', () => {
    const i18n = new I18nManager(baseConfig());
    const result = i18n.formatNumber(1234.56);
    expect(result).toContain('1');
    expect(result).toContain('234');
  });

  it('formats dates locale-aware', () => {
    const i18n = new I18nManager(baseConfig());
    const date = new Date(2026, 0, 15);
    const result = i18n.formatDate(date);
    expect(result).toBeTruthy();
  });

  it('pluralizes with Intl.PluralRules', () => {
    const i18n = new I18nManager({
      defaultLocale: 'en',
      translations: {
        en: {
          items_one: '{{count}} item',
          items_other: '{{count}} items',
        },
      },
    });
    expect(i18n.pluralize('items', 1)).toBe('1 item');
    expect(i18n.pluralize('items', 5)).toBe('5 items');
  });

  it('provides DEFAULT_TRANSLATIONS', () => {
    expect(DEFAULT_TRANSLATIONS['buttons.next']).toBe('Next');
    expect(DEFAULT_TRANSLATIONS['buttons.done']).toBe('Done');
    expect(DEFAULT_TRANSLATIONS['progress.of']).toBe('{{current}} of {{total}}');
  });

  it('uses fallbackLocale before defaultLocale', () => {
    const i18n = new I18nManager({
      defaultLocale: 'en',
      fallbackLocale: 'fr',
      translations: {
        en: { greeting: 'Hello' },
        fr: { farewell: 'Au revoir' },
        de: {},
      },
    });
    i18n.locale = 'de';
    expect(i18n.t('farewell')).toBe('Au revoir');
  });
});
