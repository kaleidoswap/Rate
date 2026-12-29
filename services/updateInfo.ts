/**
 * Snapshot of the JS bundle this install is running, for Settings → About.
 * Testers use it to confirm an OTA update landed; long-press copies the full
 * report. Reads expo-updates / expo-constants only — no extra native modules.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

export type UpdateRuntime = {
  isEnabled: boolean;
  channel: string | null;
  runtimeVersion: string | null;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  createdAt: Date | string | null;
};

export type AppVersionConstants = {
  nativeAppVersion?: string | null;
  nativeBuildVersion?: string | number | null;
  expoConfig?: {
    version?: string | null;
    ios?: { buildNumber?: string | null };
    android?: { versionCode?: number | null };
  } | null;
  platform?: {
    ios?: { buildNumber?: string | null };
    android?: { versionCode?: number | null };
  } | null;
};

export type AppUpdateInfo = {
  version: string | null;
  buildNumber: string | null;
  channel: string | null;
  runtimeVersion: string | null;
  runtimeShort: string | null;
  updatesEnabled: boolean;
  isDev: boolean;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  updateIdShort: string | null;
  createdAt: Date | null;
  createdAtLabel: string | null;
  sourceLabel: string;
  summary: string;
  details: string;
};

const SHORT = 8;

export function shortenToken(value: string | null | undefined, length = SHORT): string | null {
  if (!value) return null;
  return value.length <= length ? value : value.slice(0, length);
}

export function parseCreatedAt(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Local date and time, stable enough for a bug-report paste. */
export function formatCreatedAt(value: Date | string | null | undefined): string | null {
  const date = parseCreatedAt(value);
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function resolveAppVersion(
  constants: AppVersionConstants = Constants,
  os: string = Platform.OS,
): { version: string | null; buildNumber: string | null } {
  const version = constants.nativeAppVersion || constants.expoConfig?.version || null;
  const nativeBuild = constants.nativeBuildVersion != null && String(constants.nativeBuildVersion) !== ''
    ? String(constants.nativeBuildVersion)
    : null;
  const iosBuild = constants.expoConfig?.ios?.buildNumber || constants.platform?.ios?.buildNumber || null;
  const androidCode = constants.expoConfig?.android?.versionCode ?? constants.platform?.android?.versionCode;
  const configBuild = os === 'android'
    ? (androidCode != null ? String(androidCode) : iosBuild)
    : (iosBuild ?? (androidCode != null ? String(androidCode) : null));
  return { version, buildNumber: nativeBuild ?? configBuild };
}

export function readUpdateRuntime(updates: Partial<UpdateRuntime> = Updates): UpdateRuntime {
  return {
    isEnabled: !!updates.isEnabled,
    channel: updates.channel ?? null,
    runtimeVersion: updates.runtimeVersion ?? null,
    isEmbeddedLaunch: updates.isEmbeddedLaunch ?? true,
    updateId: updates.updateId ?? null,
    createdAt: updates.createdAt ?? null,
  };
}

export function updatesDisabledLabel(isDev: boolean): string {
  return isDev ? 'Updates disabled (dev)' : 'Updates disabled';
}

export function formatUpdateSource(runtime: UpdateRuntime, isDev: boolean): string {
  if (isDev || !runtime.isEnabled) return updatesDisabledLabel(isDev);
  if (runtime.isEmbeddedLaunch) return 'Embedded';
  return ['OTA', shortenToken(runtime.updateId), formatCreatedAt(runtime.createdAt)].filter(Boolean).join(' · ');
}

export function formatUpdateSummary(info: Pick<AppUpdateInfo, 'buildNumber' | 'channel' | 'runtimeShort' | 'sourceLabel' | 'updatesEnabled' | 'isDev'>): string {
  const build = info.buildNumber ? `Build ${info.buildNumber}` : null;
  if (info.isDev || !info.updatesEnabled) {
    return [build, info.sourceLabel].filter(Boolean).join(' · ');
  }
  return [build, info.channel, info.runtimeShort, info.sourceLabel].filter(Boolean).join(' · ');
}

export function formatUpdateDetails(info: Omit<AppUpdateInfo, 'summary' | 'details'>): string {
  const lines = [
    'KaleidoSwap Wallet',
    `Version: ${info.version ?? '—'}`,
    `Build: ${info.buildNumber ?? '—'}`,
  ];
  if (info.isDev || !info.updatesEnabled) {
    lines.push(info.sourceLabel);
    return lines.join('\n');
  }
  lines.push(
    `Channel: ${info.channel ?? '—'}`,
    `Runtime: ${info.runtimeVersion ?? '—'}`,
    `Source: ${info.isEmbeddedLaunch ? 'Embedded' : 'OTA'}`,
  );
  if (!info.isEmbeddedLaunch) {
    lines.push(`Update ID: ${info.updateId ?? '—'}`);
    if (info.createdAtLabel) lines.push(`Created: ${info.createdAtLabel}`);
  } else if (info.updateId) {
    lines.push(`Update ID: ${info.updateId}`);
  }
  return lines.join('\n');
}

export function readAppUpdateInfo(options: {
  updates?: Partial<UpdateRuntime>;
  constants?: AppVersionConstants;
  os?: string;
  isDev?: boolean;
} = {}): AppUpdateInfo {
  const runtime = readUpdateRuntime(options.updates ?? Updates);
  const { version, buildNumber } = resolveAppVersion(options.constants ?? Constants, options.os ?? Platform.OS);
  const isDev = options.isDev ?? __DEV__;
  const createdAt = parseCreatedAt(runtime.createdAt);
  const sourceLabel = formatUpdateSource(runtime, isDev);
  const base = {
    version,
    buildNumber,
    channel: runtime.channel,
    runtimeVersion: runtime.runtimeVersion,
    runtimeShort: shortenToken(runtime.runtimeVersion),
    updatesEnabled: runtime.isEnabled,
    isDev,
    isEmbeddedLaunch: runtime.isEmbeddedLaunch,
    updateId: runtime.updateId,
    updateIdShort: shortenToken(runtime.updateId),
    createdAt,
    createdAtLabel: formatCreatedAt(createdAt),
    sourceLabel,
  };
  return {
    ...base,
    summary: formatUpdateSummary(base),
    details: formatUpdateDetails(base),
  };
}
