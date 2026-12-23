import {
  getDefaultSettingsForEdition,
  getEditionConfig,
  resolveAppEdition,
} from '../config/editionConfig';
import {InMemoryStorage, SettingsStore} from '../data/settingsStore';
import {buildOverlayPayload} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';

describe('EditionConfig (personal vs publico / Pulso Ruta)', () => {
  it('resuelve personal por defecto cuando el valor nativo falta o es desconocido', () => {
    expect(resolveAppEdition(undefined)).toBe('personal');
    expect(resolveAppEdition('personal')).toBe('personal');
    expect(resolveAppEdition('publico')).toBe('publico');
  });

  it('configura defaults seguros y sin Quilicura para la edición pública Pulso Ruta', () => {
    const pub = getEditionConfig('publico');
    const defaults = getDefaultSettingsForEdition(pub);

    expect(pub.appName).toBe('Pulso Ruta');
    expect(pub.badgePrefix).toBe('PULSO RUTA');
    expect(pub.useQuilicuraBaseZones).toBe(false);
    expect(pub.showWorkZoneSettings).toBe(false);
    expect(pub.showTechnicalInspector).toBe(false);
    expect(pub.showOnboarding).toBe(true);

    expect(defaults.workZoneEnabled).toBe(false);
    expect(defaults.cashFilterEnabled).toBe(false);
    expect(defaults.autoRejectEnabled).toBe(false);
    expect(defaults.dryRunMode).toBe(true);
    expect(defaults.enableYellowAutoReject).toBe(false);
  });

  it('SettingsStore respeta y restaura los defaults de la edición pública', () => {
    const pubDefaults = getDefaultSettingsForEdition(
      getEditionConfig('publico'),
    );
    const store = new SettingsStore(new InMemoryStorage(), pubDefaults);

    expect(store.getAll().cashFilterEnabled).toBe(false);
    expect(store.getAll().workZoneEnabled).toBe(false);

    store.update({cashFilterEnabled: true, minRateClpPerKm: 700});
    expect(store.getAll().cashFilterEnabled).toBe(true);

    const reset = store.reset();
    expect(reset.cashFilterEnabled).toBe(false);
    expect(reset.workZoneEnabled).toBe(false);
  });

  it('genera badge PULSO RUTA en OverlayMapper cuando se pasa badgePrefix', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,200',
        'Pago con tarjeta',
        '3 min (0.9 km)',
        'Av. Providencia 1200, Providencia',
        '9 min (3.1 km)',
        'Av. Apoquindo 3000, Las Condes',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );
    const pubDefaults = getDefaultSettingsForEdition(
      getEditionConfig('publico'),
    );
    const evaluated = evaluateOffer(offer, pubDefaults);
    const payload = buildOverlayPayload(offer, evaluated, {
      badgePrefix: 'PULSO RUTA',
    });

    expect(evaluated.light).toBe('GREEN');
    expect(payload.badge).toBe('PULSO RUTA · VERDE');
  });
});
