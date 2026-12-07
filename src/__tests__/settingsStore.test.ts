import {
  AsyncKeyValueDriver,
  DEFAULT_SETTINGS,
  HydratableStorage,
  InMemoryStorage,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
} from '../data/settingsStore';

function createFakeAsyncDriver(initial: Record<string, string> = {}): {
  driver: AsyncKeyValueDriver;
  backing: Map<string, string>;
} {
  const backing = new Map<string, string>(Object.entries(initial));
  return {
    backing,
    driver: {
      getItem: async key => backing.get(key) ?? null,
      setItem: async (key, value) => {
        backing.set(key, value);
      },
      removeItem: async key => {
        backing.delete(key);
      },
    },
  };
}

describe('SettingsStore', () => {
  it('retorna valores por defecto seguros cuando no hay nada guardado', () => {
    const store = new SettingsStore(new InMemoryStorage());
    const settings = store.getAll();

    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings.minRateClpPerKm).toBe(500);
    expect(settings.overlayEnabled).toBe(true);
    expect(settings.autoRejectEnabled).toBe(false);
    expect(settings.dryRunMode).toBe(true);
    expect(settings.redAutoRejectSeconds).toBe(5);
    expect(settings.yellowAutoRejectSeconds).toBe(15);
    expect(settings.cashFilterEnabled).toBe(true);
  });

  it('actualiza campos parciales sin sobrescribir el resto', () => {
    const store = new SettingsStore(new InMemoryStorage());

    store.update({
      minRateClpPerKm: 650,
      redAutoRejectSeconds: 3,
      yellowAutoRejectSeconds: 10,
      cashFilterEnabled: false,
    });
    const settings = store.getAll();

    expect(settings.minRateClpPerKm).toBe(650);
    expect(settings.redAutoRejectSeconds).toBe(3);
    expect(settings.yellowAutoRejectSeconds).toBe(10);
    expect(settings.cashFilterEnabled).toBe(false);
    expect(settings.yellowTolerancePercent).toBe(5);
  });

  it('vuelve a defaults si el JSON almacenado está corrupto', () => {
    const storage = new InMemoryStorage();
    storage.set(SETTINGS_STORAGE_KEY, '{json-roto');
    const store = new SettingsStore(storage);

    expect(store.getAll()).toEqual(DEFAULT_SETTINGS);
  });

  it('restaura todos los valores al llamar reset()', () => {
    const store = new SettingsStore(new InMemoryStorage());
    store.update({minRateClpPerKm: 900, autoRejectEnabled: true});

    const resetSettings = store.reset();

    expect(resetSettings).toEqual(DEFAULT_SETTINGS);
    expect(store.getAll().minRateClpPerKm).toBe(500);
  });
});

describe('HydratableStorage (SharedPreferences write-through)', () => {
  it('hidrata datos previamente guardados al arrancar y persiste actualizaciones', async () => {
    const {driver, backing} = createFakeAsyncDriver({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({
        minRateClpPerKm: 700,
        workZoneMode: 'DESTINATION_ONLY',
      }),
    });

    const storage = new HydratableStorage(driver);
    await storage.hydrate([SETTINGS_STORAGE_KEY]);

    const store = new SettingsStore(storage);
    expect(store.getAll().minRateClpPerKm).toBe(700);
    expect(store.getAll().workZoneMode).toBe('DESTINATION_ONLY');
    expect(store.getAll().yellowAutoRejectSeconds).toBe(15);

    store.update({minRateClpPerKm: 850, overlayEnabled: false});
    const persisted = JSON.parse(backing.get(SETTINGS_STORAGE_KEY) ?? '{}');
    expect(persisted.minRateClpPerKm).toBe(850);
    expect(persisted.overlayEnabled).toBe(false);

    store.reset();
    expect(backing.has(SETTINGS_STORAGE_KEY)).toBe(false);
  });
});
