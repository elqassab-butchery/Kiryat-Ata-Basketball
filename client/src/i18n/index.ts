import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { he } from './he';

export type Locale = 'he';

/**
 * The app is Hebrew only. The -u-nu-latn extension asks the browser for Latin
 * digits in native date and number inputs.
 */
export function applyLocale(_locale: Locale = 'he'): void {
  document.documentElement.lang = 'he-u-nu-latn';
  document.documentElement.dir = 'rtl';
  document.title = he.common.appName;
}

void i18n.use(initReactI18next).init({
  resources: {
    he: { translation: he },
  },
  lng: 'he',
  fallbackLng: 'he',
  interpolation: { escapeValue: false },
  returnNull: false,
});

applyLocale('he');

export default i18n;
