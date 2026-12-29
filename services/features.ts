/**
 * Which features a build ships and which ones the user has turned on.
 *
 * The build channel (EXPO_PUBLIC_CHANNEL) sets the ceiling:
 * - `dev` (default): everything exists and Labs features start on.
 * - `beta` / `store`: Held features don't exist; Labs features (Prismo only)
 *   exist but start off until the user turns them on in Settings → Labs.
 */

export type Channel = 'dev' | 'beta' | 'store';

/** Always-on core features shipped in every build channel (dev, beta, store). */
export const CORE_FEATURES = [
  'rgbOnDevice',
  'arkade',
  'makerSwaps',
  'social',
  'map',
  'nwc',
  'rgbNode',
  'lsp',
] as const;
/** Off by default outside `dev`; only Prismo stays in Labs. */
export const LABS_FEATURES = ['prismo'] as const;
/** Not shipped outside `dev`. */
export const HELD_FEATURES = ['bark', 'merchantOffer'] as const;

export type CoreFeature = typeof CORE_FEATURES[number];
export type LabsFeature = typeof LABS_FEATURES[number];
export type HeldFeature = typeof HELD_FEATURES[number];
export type Feature = CoreFeature | LabsFeature | HeldFeature;
export type LabsState = Partial<Record<LabsFeature, boolean>>;

export function parseChannel(value: string | undefined): Channel {
  return value === 'beta' || value === 'store' ? value : 'dev';
}

// Direct member access: Expo inlines EXPO_PUBLIC_* only in this form.
export const CHANNEL: Channel = parseChannel(process.env.EXPO_PUBLIC_CHANNEL);

export function isCoreFeature(feature: Feature): feature is CoreFeature {
  return (CORE_FEATURES as readonly string[]).includes(feature);
}

export function isLabsFeature(feature: Feature): feature is LabsFeature {
  return (LABS_FEATURES as readonly string[]).includes(feature);
}

/** Whether the build ships the feature at all. */
export function isAvailable(feature: Feature, channel: Channel = CHANNEL): boolean {
  return channel === 'dev' || isCoreFeature(feature) || isLabsFeature(feature);
}

/** Whether the feature is on, given the user's Labs choices. */
export function isFeatureOn(feature: Feature, labs: LabsState | undefined, channel: Channel = CHANNEL): boolean {
  if (!isAvailable(feature, channel)) return false;
  if (isCoreFeature(feature) || !isLabsFeature(feature)) return true;
  return labs?.[feature] ?? channel === 'dev';
}

export const LABS_COPY: Record<LabsFeature, { label: string; description: string }> = {
  prismo: { label: 'Prismo', description: 'On-device AI assistant for chat and voice' },
};
