import {AppSettings} from '../domain/types';

export const SETTINGS_STORAGE_KEY = 'uberfilter.settings.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  serviceEnabled: false,
  overlayEnabled: true,

  workZoneEnabled: true,
  workZoneMode: 'BOTH_INSIDE',
  workZoneBufferMeters: 150,

  redZonesEnabled: true,
  blueZonesEnabled: true,
  blueZoneSurchargePercent: 75,

  minRateClpPerKm: 500,
  minRateClpPerHour: 12000,
  shortTripLimitMinutes: 15,
  mediumTripLimitMinutes: 22,
  yellowTolerancePercent: 5,
  includePickupDistance: true,

  autoRejectEnabled: false,
  dryRunMode: true,
  redAutoRejectSeconds: 5,
  yellowAutoRejectSeconds: 15,
  enableYellowAutoReject: true,

  cashFilterEnabled: true,
  chatAlertEnabled: true,
  chatAlertSoundEnabled: true,

  destinationChangeAlertEnabled: true,
  maxAllowedDeltaKm: 2.0,
  maxAllowedDeltaPercent: 30,
  alarmVolumePercent: 85,
};

export interface KeyValueStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
}

export interface AsyncKeyValueDriver {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class InMemoryStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();

  getString(key: string): string | undefined {
    return this.store.get(key);
  }

  set(key: string, value: string): void {
    this.store.set(key, value);
  }

  delete(key: string): void {
    this.store.delete(key);
  }
}

export class HydratableStorage implements KeyValueStorage {
  private readonly cache = new Map<string, string>();

  constructor(private readonly driver: AsyncKeyValueDriver) {}

  async hydrate(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map(async key => {
        const value = await this.driver.getItem(key);
        if (value !== null) {
          this.cache.set(key, value);
        }
      }),
    );
  }

  getString(key: string): string | undefined {
    return this.cache.get(key);
  }

  set(key: string, value: string): void {
    this.cache.set(key, value);
    void this.driver.setItem(key, value).catch(() => {});
  }

  delete(key: string): void {
    this.cache.delete(key);
    void this.driver.removeItem(key).catch(() => {});
  }
}

export class SettingsStore {
  private readonly defaults: AppSettings;

  constructor(
    private readonly storage: KeyValueStorage,
    baseDefaults: AppSettings = DEFAULT_SETTINGS,
  ) {
    this.defaults = {...baseDefaults};
  }

  getAll(): AppSettings {
    const raw = this.storage.getString(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return {...this.defaults};
    }

    try {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {...this.defaults, ...parsed};
    } catch {
      return {...this.defaults};
    }
  }

  update(partial: Partial<AppSettings>): AppSettings {
    const next: AppSettings = {
      ...this.getAll(),
      ...partial,
    };
    this.storage.set(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  reset(): AppSettings {
    this.storage.delete(SETTINGS_STORAGE_KEY);
    return {...this.defaults};
  }
}
