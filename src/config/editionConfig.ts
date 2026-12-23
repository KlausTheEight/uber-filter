import {BlueZoneConfig, DEFAULT_BLUE_ZONES} from '../domain/rules/BlueZoneRule';
import {DEFAULT_RED_ZONES, RedZoneConfig} from '../domain/rules/RedZoneRule';
import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {AppSettings} from '../domain/types';
import {getNativeEditionConstants} from '../native/AccessibilityBridge';

export type AppEdition = 'personal' | 'publico';

export interface EditionConfig {
  edition: AppEdition;
  appName: string;
  headerTitle: string;
  badgePrefix: string;
  exportTitle: string;
  useQuilicuraBaseZones: boolean;
  showWorkZoneSettings: boolean;
  showTechnicalInspector: boolean;
  showOnboarding: boolean;
  defaultSettingsOverrides: Partial<AppSettings>;
}

const PERSONAL_CONFIG: EditionConfig = {
  edition: 'personal',
  appName: 'UberFilter',
  headerTitle: 'UberFilter · Quilicura',
  badgePrefix: 'UBERFILTER',
  exportTitle: 'UberFilter · Overrides de Calles',
  useQuilicuraBaseZones: true,
  showWorkZoneSettings: true,
  showTechnicalInspector: true,
  showOnboarding: false,
  defaultSettingsOverrides: {},
};

const PUBLICO_CONFIG: EditionConfig = {
  edition: 'publico',
  appName: 'Pulso Ruta',
  headerTitle: 'Pulso Ruta',
  badgePrefix: 'PULSO RUTA',
  exportTitle: 'Pulso Ruta · Mis Zonas',
  useQuilicuraBaseZones: false,
  showWorkZoneSettings: false,
  showTechnicalInspector: false,
  showOnboarding: true,
  defaultSettingsOverrides: {
    workZoneEnabled: false,
    cashFilterEnabled: false,
    autoRejectEnabled: false,
    dryRunMode: true,
    enableYellowAutoReject: false,
  },
};

export function resolveAppEdition(raw?: string | null): AppEdition {
  return raw === 'publico' ? 'publico' : 'personal';
}

export function getEditionConfig(edition: AppEdition): EditionConfig {
  return edition === 'publico' ? PUBLICO_CONFIG : PERSONAL_CONFIG;
}

export function getActiveEditionConfig(): EditionConfig {
  const nativeConstants = getNativeEditionConstants();
  const edition = resolveAppEdition(nativeConstants.APP_EDITION);
  const base = getEditionConfig(edition);

  if (nativeConstants.APP_BRAND_BADGE) {
    return {
      ...base,
      badgePrefix: nativeConstants.APP_BRAND_BADGE,
    };
  }
  return base;
}

export function getDefaultSettingsForEdition(
  config: EditionConfig = getActiveEditionConfig(),
): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...config.defaultSettingsOverrides,
  };
}

export function getBaseRedZonesForEdition(
  config: EditionConfig = getActiveEditionConfig(),
): RedZoneConfig[] {
  return config.useQuilicuraBaseZones ? DEFAULT_RED_ZONES : [];
}

export function getBaseBlueZonesForEdition(
  config: EditionConfig = getActiveEditionConfig(),
): BlueZoneConfig[] {
  return config.useQuilicuraBaseZones ? DEFAULT_BLUE_ZONES : [];
}
