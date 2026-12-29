import React, { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrandLoading } from './BrandLoading';

let covered = true;
let revealTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

/**
 * Drop the startup cover after the first real screen has laid out.
 * The root replace fades in, so wait until that fade has finished; otherwise
 * the cover lifts onto a blank frame.
 */
export function revealStartup() {
  if (!covered || revealTimer) return;
  revealTimer = setTimeout(() => {
    revealTimer = null;
    if (!covered) return;
    covered = false;
    emit();
  }, 900);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function isCovered() {
  return covered;
}

/**
 * Keeps BrandLoading above the navigator until the destination screen is on
 * screen, so startup never drops to a blank frame between the loader and Home.
 */
export function StartupCover() {
  const showing = useSyncExternalStore(subscribe, isCovered, isCovered);
  if (!showing) return null;
  return (
    <View style={styles.cover} pointerEvents="auto">
      <BrandLoading />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFillObject, zIndex: 20 },
});
