import enLocale from '../data/locales/en.json';
import trLocale from '../data/locales/tr.json';

export type Locale = 'tr' | 'en';
export type TranslationKey = keyof typeof trLocale;
export type TranslationParams = Record<string, string | number>;
export type LocaleListener = (locale: Locale) => void;

const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  tr: trLocale,
  en: enLocale,
};

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}

export interface I18nInstance {
  getLocale: () => Locale;
  setLocale: (locale: Locale) => void;
  subscribeLocale: (listener: LocaleListener) => () => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
}

export function createI18n(initialLocale: Locale = 'tr'): I18nInstance {
  let currentLocale: Locale = initialLocale;
  const listeners = new Set<LocaleListener>();

  const getLocale = (): Locale => currentLocale;

  const setLocale = (nextLocale: Locale): void => {
    if (nextLocale === currentLocale) return;
    currentLocale = nextLocale;
    for (const listener of listeners) {
      listener(currentLocale);
    }
  };

  const subscribeLocale = (listener: LocaleListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const t = (key: TranslationKey, params?: TranslationParams): string => {
    const dictionary = DICTIONARIES[currentLocale];
    const template = dictionary[key];
    return interpolate(template, params);
  };

  return {
    getLocale,
    setLocale,
    subscribeLocale,
    t,
  };
}

const defaultI18n = createI18n('tr');

export const getLocale = defaultI18n.getLocale;
export const setLocale = defaultI18n.setLocale;
export const subscribeLocale = defaultI18n.subscribeLocale;
export const t = defaultI18n.t;
