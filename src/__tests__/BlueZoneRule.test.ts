import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {buildOverlayPayload} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';
import {
  BlueZoneConfig,
  computeBlueZoneMinRate,
  DEFAULT_BLUE_ZONES,
  evaluateBlueZoneRule,
} from '../domain/rules/BlueZoneRule';

const SAMPLE_BLUE_ZONES: BlueZoneConfig[] = [
  {
    id: 'zona_azul_1',
    name: 'Zona Azul 1',
    commune: 'quilicura',
    enabled: true,
    keywords: ['valle lo campino'],
    streets: ['calle prueba azul', 'pasaje lo campino'],
    polygon: [
      [-70.735756, -33.372299],
      [-70.734999, -33.390099],
      [-70.718435, -33.390754],
      [-70.710203, -33.376774],
      [-70.709699, -33.373291],
      [-70.712111, -33.374101],
      [-70.713354, -33.37513],
      [-70.735756, -33.372299],
    ],
  },
];

describe('BlueZoneRule (Zonas Azules)', () => {
  it('carga el polígono real de blue_zones.json', () => {
    expect(DEFAULT_BLUE_ZONES.length).toBeGreaterThanOrEqual(1);
    expect(computeBlueZoneMinRate(500, 75)).toBe(875);
  });

  it('marca AZUL con timer largo (15s) cuando el viaje paga $500/km (< +75%)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP2,000',
        '3 min (1.0 km)',
        'Mall Arauco Quilicura',
        '7 min (3.0 km)',
        'Calle Prueba Azul 220, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const result = evaluateOffer(
      offer,
      {
        ...DEFAULT_SETTINGS,
        minRateClpPerKm: 500,
        blueZoneSurchargePercent: 75,
        autoRejectEnabled: true,
        redAutoRejectSeconds: 5,
        yellowAutoRejectSeconds: 15,
        enableYellowAutoReject: true,
      },
      {now: new Date(2026, 10, 29, 15, 0, 0), blueZones: SAMPLE_BLUE_ZONES},
    );

    expect(result.light).toBe('BLUE');
    expect(result.primaryReason).toBe('BLUE_ZONE_LOW_RATE');
    expect(result.displayHeadline).toContain('ZONA AZUL');
    expect(result.displaySubline).toContain('Zona Azul 1 (Destino)');
    expect(result.displaySubline).toContain('$875/km');
    expect(result.autoRejectDelaySec).toBe(15);

    const payload = buildOverlayPayload(offer, result, {autoHideMs: 12000});
    expect(payload.badge).toBe('UBERFILTER · AZUL');
    expect(payload.autoHideMs).toBe(20000);
  });

  it('marca VERDE sin auto-rechazo cuando el viaje en Zona Azul paga $900/km (>= +75%)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,600',
        '3 min (1.0 km)',
        'Calle Prueba Azul 220, Quilicura',
        '7 min (3.0 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const result = evaluateOffer(
      offer,
      {
        ...DEFAULT_SETTINGS,
        minRateClpPerKm: 500,
        blueZoneSurchargePercent: 75,
        autoRejectEnabled: true,
      },
      {now: new Date(2026, 10, 29, 15, 0, 0), blueZones: SAMPLE_BLUE_ZONES},
    );

    expect(result.light).toBe('GREEN');
    expect(result.primaryReason).toBe('OK');
    expect(result.displaySubline).toContain('+75%');
    expect(result.autoRejectDelaySec).toBeNull();
  });

  it('mantiene ROJO (5s) si la tarifa ya está bajo el mínimo normal ($400/km)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP1,600',
        '3 min (1.0 km)',
        'Mall Arauco Quilicura',
        '7 min (3.0 km)',
        'Calle Prueba Azul 220, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const result = evaluateOffer(
      offer,
      {
        ...DEFAULT_SETTINGS,
        minRateClpPerKm: 500,
        autoRejectEnabled: true,
        redAutoRejectSeconds: 5,
      },
      {now: new Date(2026, 10, 29, 15, 0, 0), blueZones: SAMPLE_BLUE_ZONES},
    );

    expect(result.light).toBe('RED');
    expect(result.primaryReason).toBe('LOW_RATE_PER_KM');
    expect(result.autoRejectDelaySec).toBe(5);
  });

  it('aplica tanto a origen como a destino, evalúa polígono GPS y respeta toggle apagado', () => {
    const byOriginPolygon = evaluateBlueZoneRule(
      {originText: 'Sin calle', destinationText: 'Mall Arauco Quilicura'},
      {blueZonesEnabled: true},
      {
        blueZones: SAMPLE_BLUE_ZONES,
        originPoint: {lat: -33.3789, lng: -70.7192},
        destinationPoint: {lat: -33.3665, lng: -70.7295},
      },
    );
    expect(byOriginPolygon.matched).toBe(true);
    expect(byOriginPolygon.scopeLabel).toBe('Origen');

    const disabled = evaluateBlueZoneRule(
      {
        originText: 'Calle Prueba Azul 100, Quilicura',
        destinationText: 'Mall Arauco Quilicura',
      },
      {blueZonesEnabled: false},
      {blueZones: SAMPLE_BLUE_ZONES},
    );
    expect(disabled.matched).toBe(false);
  });

  it('marca ROJO (5s) en Zona Azul si está bajo el umbral base ($485/km < $500/km) sin tolerancia amarilla', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP1,940',
        '3 min (1.0 km)',
        'Mall Arauco Quilicura',
        '7 min (3.0 km)',
        'Calle Prueba Azul 220, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const result = evaluateOffer(
      offer,
      {
        ...DEFAULT_SETTINGS,
        minRateClpPerKm: 500,
        yellowTolerancePercent: 5,
        blueZoneSurchargePercent: 75,
        autoRejectEnabled: true,
        redAutoRejectSeconds: 5,
      },
      {now: new Date(2026, 10, 29, 15, 0, 0), blueZones: SAMPLE_BLUE_ZONES},
    );

    expect(result.light).toBe('RED');
    expect(result.primaryReason).toBe('LOW_RATE_PER_KM');
    expect(result.autoRejectDelaySec).toBe(5);
  });
});
