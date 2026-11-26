import translations from './fr.json';

type TranslationKey = keyof typeof translations;

export function useTranslation() {
  const t = (key: TranslationKey): string => {
    return translations[key] || key;
  };
  return { t };
}

export function t(key: TranslationKey): string {
  return translations[key] || key;
}