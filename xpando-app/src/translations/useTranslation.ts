import { useSyncExternalStore } from "react";
import french from "./fr.json";
import { getLanguage, registerDictionary, setLanguage, subscribe, t, type Language } from "./translate";

export { locale, setLanguage, t, type Language, type TranslationValues } from "./translate";

registerDictionary("fr", french);

/** Re-renders the component when the language changes. Components that call `t` should use it. */
export function useTranslation() {
  const language = useSyncExternalStore(subscribe, getLanguage, () => "en" as Language);
  return { language, setLanguage, t };
}
