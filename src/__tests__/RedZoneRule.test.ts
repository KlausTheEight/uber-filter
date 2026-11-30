import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';
import {
  DEFAULT_RED_ZONES,
  evaluateRedZoneRule,
  RedZoneConfig,
} from '../domain/rules/RedZoneRule';

const SAMPLE_ZONES: RedZoneConfig[] = [
  {
    id: 'parinacota_sur',
    name: 'Parinacota Sur',
    commune: 'quilicura',
    enabled: true,
    keywords: ['parinacota', 'poblacion parinacota'],
    streets: ['chipana', 'pasaje volcan parinacota', 'pasaje san luis'],
    polygon: [
      [-70.752834, -33.364172],
      [-70.755452, -33.366358],
      [-70.750161, -33.367556],
      [-70.749576, -33.3648],
      [-70.752834, -33.364172],
    ],
  },
];

describe('RedZoneRule (CU-02)', () => {
  it('carga los 3 polígonos reales de red_zones.json', () => {
    expect(DEFAULT_RED_ZONES.length).toBe(3);
  });

  it('detecta destino en Zona Roja por calle interior y por keyword', () => {
    const byStreet = evaluateRedZoneRule(
      {
        originText: 'Mall Arauco Quilicura',
        destinationText: 'Chipana 450, Quilicura',
      },
      {redZonesEnabled: true},
      {redZones: SAMPLE_ZONES},
    );

    const byKeyword = evaluateRedZoneRule(
      {
        originText: 'Población Parinacota, Quilicura',
        destinationText: 'Mall Arauco Quilicura',
      },
      {redZonesEnabled: true},
      {redZones: SAMPLE_ZONES},
    );

    expect(byStreet.blocked).toBe(true);
    expect(byStreet.reason).toBe('RED_ZONE_DESTINATION');
    expect(byStreet.destinationMatch?.zoneName).toBe('Parinacota Sur');

    expect(byKeyword.blocked).toBe(true);
    expect(byKeyword.reason).toBe('RED_ZONE_ORIGIN');
  });

  it('evita falso positivo cuando una avenida principal comparte nombre con un pasaje o en otra comuna', () => {
    const mainAvenue = evaluateRedZoneRule(
      {
        originText: 'Av. San Luis 1200, Quilicura',
        destinationText: 'Mall Arauco Quilicura',
      },
      {redZonesEnabled: true},
      {redZones: SAMPLE_ZONES},
    );

    const otherCommune = evaluateRedZoneRule(
      {
        originText: 'Chipana 200, Maipú',
        destinationText: 'Mall Arauco Quilicura',
      },
      {redZonesEnabled: true},
      {redZones: SAMPLE_ZONES},
    );

    expect(mainAvenue.blocked).toBe(false);
    expect(otherCommune.blocked).toBe(false);
  });

  it('detecta coordenadas GPS dentro del polígono exacto de Parinacota Sur', () => {
    const inside = evaluateRedZoneRule(
      {originText: 'Sin calle', destinationText: 'Sin calle'},
      {redZonesEnabled: true},
      {
        redZones: SAMPLE_ZONES,
        originPoint: {lat: -33.3665, lng: -70.7295},
        destinationPoint: {lat: -33.3657, lng: -70.7520},
      },
    );

    expect(inside.blocked).toBe(true);
    expect(inside.reason).toBe('RED_ZONE_DESTINATION');
    expect(inside.destinationMatch?.matchedBy).toBe('POLYGON');
  });

  it('aplica prioridad P2 en RulesEngine sobre tarifa GREEN dentro de Quilicura y respeta toggle apagado', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP4,500',
        '3 min (1.0 km)',
        'Mall Arauco Quilicura',
        '6 min (2.0 km)',
        'Chipana 450, Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const blocked = evaluateOffer(
      offer,
      {...DEFAULT_SETTINGS, redZonesEnabled: true, autoRejectEnabled: true},
      {now: new Date(2026, 10, 28, 15, 0, 0), redZones: SAMPLE_ZONES},
    );

    const disabled = evaluateOffer(
      offer,
      {...DEFAULT_SETTINGS, redZonesEnabled: false},
      {now: new Date(2026, 10, 28, 15, 0, 0), redZones: SAMPLE_ZONES},
    );

    expect(blocked.light).toBe('RED');
    expect(blocked.primaryReason).toBe('RED_ZONE_DESTINATION');
    expect(blocked.displayHeadline).toBe('RECHAZAR · ZONA ROJA');
    expect(blocked.displaySubline).toContain('Parinacota Sur (Destino)');
    expect(blocked.autoRejectDelaySec).toBe(5);

    expect(disabled.light).toBe('GREEN');
    expect(disabled.primaryReason).toBe('OK');
  });
});
