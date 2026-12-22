import { useContext, useSyncExternalStore } from 'react';
import { ReactReduxContext } from 'react-redux';
import { resolveAppLanguage, translate } from './language';

const noopSubscribe = () => () => {};

/**
 * Leaf-component language hook that reads `settings.language` from Redux when
 * mounted inside a `<Provider>` and falls back to `'system'` otherwise, without
 * pulling `store/hooks` (and wallet protocols) into standalone component tests.
 */
export function useSafeAppLanguage() {
  const redux = useContext(ReactReduxContext);
  const preference = useSyncExternalStore(
    redux?.store ? redux.store.subscribe : noopSubscribe,
    () => (redux?.store?.getState() as { settings?: { language?: string } } | undefined)?.settings?.language ?? 'system',
    () => 'system',
  );
  const language = resolveAppLanguage(preference);
  return { language, preference, t: (text: string) => translate(language, text) };
}
