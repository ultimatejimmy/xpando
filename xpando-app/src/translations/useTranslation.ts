import { useSyncExternalStore } from "react";
import english from "./en.json";
import french from "./fr.json";

export type Language = "en" | "fr";

type TranslationKey = keyof typeof french;
type TranslationDictionary = Record<TranslationKey, string>;

const dictionaries: Record<Language, TranslationDictionary> = {
  en: english,
  fr: french,
};
const LANGUAGE_STORAGE_KEY = "xpando.language";

function storedLanguage(): Language {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY) === "en" ? "en" : "fr";
  } catch {
    return "fr";
  }
}

let currentLanguage = storedLanguage();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getLanguage() {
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

export function useTranslation() {
  const language = useSyncExternalStore(subscribe, getLanguage, () => "fr");
  return { language, setLanguage, t };
}

export function t(key: TranslationKey): string {
  return dictionaries[currentLanguage][key] ?? french[key] ?? key;
}
