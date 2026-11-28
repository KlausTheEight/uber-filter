import {NativeEventEmitter, NativeModules} from 'react-native';
import {AsyncKeyValueDriver} from '../data/settingsStore';
import {OverlayDisplayPayload} from '../domain/OverlayMapper';
import {ScreenBounds} from '../domain/types';

export interface NativeScreenSnapshot {
  packageName: string;
  timestampMs: number;
  textNodes: string[];
  rejectButtonBounds?: ScreenBounds | null;
}

interface UberAccessibilityNativeModule {
  isServiceEnabled(): Promise<boolean>;
  getLastSnapshot(): Promise<NativeScreenSnapshot | null>;
  openAccessibilitySettings(): void;
  getStorageItem(key: string): Promise<string | null>;
  setStorageItem(key: string, value: string): Promise<boolean>;
  removeStorageItem(key: string): Promise<boolean>;
  showOverlay(
    light: string,
    badge: string,
    headline: string,
    subline: string,
    meta: string,
    autoHideMs: number,
  ): Promise<boolean>;
  hideOverlay(): void;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const nativeModule = NativeModules.UberAccessibilityModule as
  | UberAccessibilityNativeModule
  | undefined;

const EVENT_SCREEN_SNAPSHOT = 'onScreenSnapshot';

export function isNativeBridgeAvailable(): boolean {
  return nativeModule != null;
}

export function createNativeStorageDriver(): AsyncKeyValueDriver | null {
  if (!nativeModule) {
    return null;
  }
  return {
    getItem: key => nativeModule.getStorageItem(key),
    setItem: async (key, value) => {
      await nativeModule.setStorageItem(key, value);
    },
    removeItem: async key => {
      await nativeModule.removeStorageItem(key);
    },
  };
}

export async function isAccessibilityServiceEnabled(): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.isServiceEnabled();
}

export async function getLastScreenSnapshot(): Promise<NativeScreenSnapshot | null> {
  if (!nativeModule) {
    return null;
  }
  return nativeModule.getLastSnapshot();
}

export function openAccessibilitySettings(): void {
  nativeModule?.openAccessibilitySettings();
}

export async function showNativeOverlay(
  payload: OverlayDisplayPayload,
): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.showOverlay(
    payload.light,
    payload.badge,
    payload.headline,
    payload.subline,
    payload.meta,
    payload.autoHideMs,
  );
}

export function hideNativeOverlay(): void {
  nativeModule?.hideOverlay();
}

export function subscribeToScreenSnapshots(
  callback: (snapshot: NativeScreenSnapshot) => void,
): () => void {
  if (!nativeModule) {
    return () => {};
  }

  const emitter = new NativeEventEmitter(nativeModule);
  const subscription = emitter.addListener(
    EVENT_SCREEN_SNAPSHOT,
    (payload: unknown) => {
      callback(payload as NativeScreenSnapshot);
    },
  );
  return () => subscription.remove();
}
