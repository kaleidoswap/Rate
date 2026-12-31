import { kaleidoFonts } from '@kaleidorg/kaleido-ui/native/fonts';

/**
 * kaleido-ui's faces, with Satoshi from this app: the library's Satoshi files all
 * carry the same internal name, so iOS drew every weight as Regular. Drop these
 * once the app is on a kaleido-ui release with the names fixed.
 */
export const appFonts: Record<string, number> = {
  ...kaleidoFonts,
  'Satoshi-Regular': require('../assets/fonts/Satoshi-Regular.ttf'),
  'Satoshi-Medium': require('../assets/fonts/Satoshi-Medium.ttf'),
  'Satoshi-Bold': require('../assets/fonts/Satoshi-Bold.ttf'),
  'Satoshi-Black': require('../assets/fonts/Satoshi-Black.ttf'),
};
