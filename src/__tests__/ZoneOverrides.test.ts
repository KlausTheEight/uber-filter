import {DEFAULT_SETTINGS, InMemoryStorage} from '../data/settingsStore';
import {
  applyBlueZoneOverrides,
  applyRedZoneOverrides,
  getEffectiveRedZonesSummary,
  ZoneOverridesStore,
} from '../data/zoneOverridesStore';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {DEFAULT_BLUE_ZONES} from '../domain/rules/BlueZoneRule';
import {DEFAULT_RED_ZONES} from '../domain/rules/RedZoneRule';
import {evaluateOffer} from '../domain/RulesEngine';

describe('ZoneOverridesStore y resolución de calles (Sub-tanda 4.2a)', () => {
  it('agrega una calle personalizada a Zona Roja y bloquea ofertas hacia ella', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);

    const overrides = store.addRedStreet('Pasaje Los Álamos');
    expect(overrides.redAdded).toEqual(['Pasaje Los Álamos']);

    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,500',
        'Pago con tarjeta',
        '4 min (1.0 km)',
        'Lo Marcoleta, Quilicura',
        '8 min (3.0 km)',
        'Pasaje Los Alamos 450, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const baseEval = evaluateOffer(offer, DEFAULT_SETTINGS);
    expect(baseEval.light).toBe('GREEN');

    const overrideEval = evaluateOffer(offer, DEFAULT_SETTINGS, {
      zoneOverrides: overrides,
    });
    expect(overrideEval.light).toBe('RED');
    expect(overrideEval.primaryReason).toBe('RED_ZONE_DESTINATION');
  });

  it('excluye una calle base de Zona Roja y permite restaurarla después', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);

    const firstRedZone = DEFAULT_RED_ZONES.find(
      z => z.enabled && z.streets.length > 0,
    );
    expect(firstRedZone).toBeDefined();
    const sampleStreet = firstRedZone!.streets[0];

    const excluded = store.excludeRedStreet(sampleStreet);
    expect(excluded.redExcluded).toContain(sampleStreet);

    const resolvedExcluded = applyRedZoneOverrides(DEFAULT_RED_ZONES, excluded);
    const matchingAfterExclude = resolvedExcluded
      .flatMap(z => z.streets)
      .filter(s => s.toLowerCase() === sampleStreet.toLowerCase());
    expect(matchingAfterExclude).toHaveLength(0);

    const restored = store.restoreRedStreet(sampleStreet);
    expect(restored.redExcluded).toHaveLength(0);

    const summary = getEffectiveRedZonesSummary(excluded);
    expect(summary.excludedCount).toBe(1);
    expect(summary.activeStreetCount).toBe(summary.baseStreetCount - 1);
  });

  it('prioriza Zona Roja sobre Zona Azul al mover una calle personalizada', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);

    store.addBlueStreet('Calle Prueba Prioridad');
    const afterRed = store.addRedStreet('calle prueba prioridad');

    expect(afterRed.redAdded).toHaveLength(1);
    expect(afterRed.blueAdded).toHaveLength(0);

    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,600',
        'Pago con tarjeta',
        '4 min (1.0 km)',
        'Lo Marcoleta, Quilicura',
        '8 min (3.0 km)',
        'Calle Prueba Prioridad 123, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS, {
      zoneOverrides: afterRed,
    });
    expect(evalRes.light).toBe('RED');
  });

  it('agrega y excluye calles de Zona Azul exigiendo recargo cuando corresponde', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);

    const overrides = store.addBlueStreet('Pasaje Mirador Azul');
    const resolvedBlue = applyBlueZoneOverrides(DEFAULT_BLUE_ZONES, overrides);
    expect(resolvedBlue.some(z => z.id === 'custom_blue_overrides')).toBe(true);

    // $2.400 en 4 km = $600/km (cumple $500/km base, pero bajo +75% = $875/km -> AZUL)
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP2,400',
        'Pago con tarjeta',
        '3 min (1.0 km)',
        'Lo Marcoleta, Quilicura',
        '9 min (3.0 km)',
        'Pasaje Mirador Azul 99, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS, {
      zoneOverrides: overrides,
    });
    expect(evalRes.light).toBe('BLUE');
  });
});
