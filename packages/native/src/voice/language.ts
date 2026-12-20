const DEVANAGARI_RE = /[\u0900-\u097F]/;
const ARABIC_RE = /[\u0600-\u06FF]/;
const BENGALI_RE = /[\u0980-\u09FF]/;
const TAMIL_RE = /[\u0B80-\u0BFF]/;
const TELUGU_RE = /[\u0C00-\u0C7F]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/;
const GUJARATI_RE = /[\u0A80-\u0AFF]/;
const GURMUKHI_RE = /[\u0A00-\u0A7F]/;
const MALAYALAM_RE = /[\u0D00-\u0D7F]/;

/**
 * Infers the narration language from Unicode script ranges.
 * Extracted and generalised from Rahi Seva's battle-tested Devanagari detector
 * so Hinglish/Hindi/English (and major Indic/Arabic scripts) pick the right
 * cloud TTS voice automatically.
 */
export function detectLanguageFromText(text: string): string | null {
  if (!text) return null;
  if (DEVANAGARI_RE.test(text)) return 'hi';
  if (BENGALI_RE.test(text)) return 'bn';
  if (TAMIL_RE.test(text)) return 'ta';
  if (TELUGU_RE.test(text)) return 'te';
  if (KANNADA_RE.test(text)) return 'kn';
  if (GUJARATI_RE.test(text)) return 'gu';
  if (GURMUKHI_RE.test(text)) return 'pa';
  if (MALAYALAM_RE.test(text)) return 'ml';
  if (ARABIC_RE.test(text)) return 'ar';
  return null;
}
