// The language state and `t`. No React and no JSON imports, so plain-TypeScript logic (and its
// tests, run with node --experimental-strip-types) can use it. The React hook and the dictionaries
// are in useTranslation.ts.

export type Language = "en" | "fr";

export type TranslationValues = Record<string, string | number>;

const LANGUAGE_STORAGE_KEY = "xpando.language";

const dictionaries: Record<string, Record<string, string>> = {};

/** Adds the translations for one language. English needs none: the English text is the key. */
export function registerDictionary(language: Language, dictionary: Record<string, string>) {
  dictionaries[language] = dictionary;
}

function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "fr";
}

/** The saved choice, else the system language when it is one we have, else English. */
function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    // Storage can be unavailable; fall through to the system language.
  }
  const system = typeof navigator !== "undefined" ? (navigator.language ?? "").toLowerCase() : "";
  return system.startsWith("fr") ? "fr" : "en";
}

let currentLanguage: Language = initialLanguage();
const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLanguage(): Language {
  return currentLanguage;
}

export function setLanguage(language: Language) {
  if (language === currentLanguage) return;

  currentLanguage = language;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch (error) {
    console.error("Could not save the selected language.", error);
  }
  listeners.forEach((listener) => listener());
}

/** The locale for dates and numbers in the chosen language. */
export function locale(): string {
  return currentLanguage === "fr" ? "fr-FR" : "en-US";
}

/**
 * The English text is the key: `t("Search phrases")` is the English text as written, or its
 * translation. A missing translation falls back to the English text. Values go in as `{name}`
 * placeholders: `t("Added {name}.", { name })`.
 */
export function t(text: string, values?: TranslationValues): string {
  const translated = dictionaries[currentLanguage]?.[text] || text;
  if (!values) return translated;
  // A function replacer keeps "$" in the values from being read as a replacement pattern.
  return translated.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}
