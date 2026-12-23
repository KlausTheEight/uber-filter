import {
  getDefaultSettingsForEdition,
  getEditionConfig,
} from '../config/editionConfig';
import {InMemoryStorage, SettingsStore} from '../data/settingsStore';
import {shouldAutoShowOnboarding} from '../ui/OnboardingModal';

describe('Onboarding Pulso Ruta (Sub-tanda 5.4)', () => {
  it('solo abre automáticamente en edición pública tras hidratar y si no está completado', () => {
    expect(
      shouldAutoShowOnboarding({
        showOnboarding: true,
        storageHydrated: false,
        onboardingCompleted: undefined,
      }),
    ).toBe(false);

    expect(
      shouldAutoShowOnboarding({
        showOnboarding: true,
        storageHydrated: true,
        onboardingCompleted: undefined,
      }),
    ).toBe(true);

    expect(
      shouldAutoShowOnboarding({
        showOnboarding: true,
        storageHydrated: true,
        onboardingCompleted: true,
      }),
    ).toBe(false);

    expect(
      shouldAutoShowOnboarding({
        showOnboarding: false,
        storageHydrated: true,
        onboardingCompleted: undefined,
      }),
    ).toBe(false);
  });

  it('persiste onboardingCompleted en SettingsStore sin alterar defaults públicos', () => {
    const pubDefaults = getDefaultSettingsForEdition(
      getEditionConfig('publico'),
    );
    const store = new SettingsStore(new InMemoryStorage(), pubDefaults);

    expect(store.getAll().onboardingCompleted).toBeUndefined();
    const updated = store.update({onboardingCompleted: true});
    expect(updated.onboardingCompleted).toBe(true);
    expect(store.getAll().onboardingCompleted).toBe(true);
  });
});
