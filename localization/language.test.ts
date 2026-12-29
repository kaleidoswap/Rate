import {
  getAppLanguage,
  LANGUAGE_OPTIONS,
  resolveAppLanguage,
  SUPPORTED_LANGUAGES,
  translate,
  type AppLanguage,
} from './language';
import { extraLocales } from './locales';
import { getStore } from '../store/storeProvider';

jest.mock('../store/storeProvider', () => ({ getStore: jest.fn() }));

it('follows the system locale or the explicit app choice for all 9 supported languages', () => {
  expect(resolveAppLanguage('system', 'it_IT')).toBe('it');
  expect(resolveAppLanguage('system', 'es-MX')).toBe('es');
  expect(resolveAppLanguage('system', 'fr-FR')).toBe('fr');
  expect(resolveAppLanguage('system', 'de-DE')).toBe('de');
  expect(resolveAppLanguage('system', 'pt_BR')).toBe('pt');
  expect(resolveAppLanguage('system', 'ja-JP')).toBe('ja');
  expect(resolveAppLanguage('system', 'ko-KR')).toBe('ko');
  expect(resolveAppLanguage('system', 'zh-Hans-CN')).toBe('zh');
  expect(resolveAppLanguage('system', 'sv-SE')).toBe('en');
  expect(resolveAppLanguage('en', 'it-IT')).toBe('en');
  expect(resolveAppLanguage('it', 'en-US')).toBe('it');
  expect(resolveAppLanguage('ja', 'en-US')).toBe('ja');
});

it('reads the current persisted preference each time for QVAC', () => {
  let language = 'it';
  (getStore as jest.Mock).mockReturnValue({ getState: () => ({ settings: { language } }) });
  expect(getAppLanguage()).toBe('it');
  language = 'ja';
  expect(getAppLanguage()).toBe('ja');
  language = 'en';
  expect(getAppLanguage()).toBe('en');
});

it('translates navigation across languages and falls back for untranslated text', () => {
  expect(LANGUAGE_OPTIONS).toHaveLength(SUPPORTED_LANGUAGES.length);
  expect(translate('it', 'Activity')).toBe('Attività');
  expect(translate('es', 'Activity')).toBe('Actividad');
  expect(translate('fr', 'Activity')).toBe('Activité');
  expect(translate('de', 'Activity')).toBe('Aktivität');
  expect(translate('pt', 'Activity')).toBe('Atividade');
  expect(translate('ja', 'Activity')).toBe('アクティビティ');
  expect(translate('ko', 'Activity')).toBe('활동');
  expect(translate('zh', 'Activity')).toBe('活动');
  expect(translate('en', 'Activity')).toBe('Activity');
  expect(translate('it', 'Spark')).toBe('Spark');
  expect(translate('ja', 'Spark')).toBe('Spark');
  expect(translate('it', 'Updates disabled (dev)')).toBe('Aggiornamenti disattivati (dev)');
  expect(translate('it', 'Long-press to copy update details')).toBe('Tieni premuto per copiare i dettagli dell’aggiornamento');
});

it('keeps all 7 extra locales complete on the shared key set', () => {
  const referenceKeys = Object.keys(extraLocales.es).sort();
  for (const [lang, dict] of Object.entries(extraLocales)) {
    expect(Object.keys(dict).sort()).toEqual(referenceKeys);
    for (const key of referenceKeys) {
      expect(dict[key]?.trim().length).toBeGreaterThan(0);
    }
    expect(translate(lang as AppLanguage, 'Advanced mode')).toBe(dict['Advanced mode']);
  }
});
