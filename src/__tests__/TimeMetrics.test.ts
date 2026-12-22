import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {buildOverlayPayload} from '../domain/OverlayMapper';
import {parseTripDurations} from '../domain/parser/DurationParser';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';

describe('DurationParser y TimeMetricsRule (Sub-tanda 4.1a)', () => {
  it('parsea capturas reales de Uber ignorando pines 1-2 min y espacios NBSP', () => {
    const macarenaNodes = [
      '+CLP\u00a02,650',
      '1-2 min',
      '1-2 min',
      'UberX',
      'Exclusivo',
      'CLP2,307',
      'CLP491/km est.',
      'Pago con tarjeta',
      '4.73',
      'Macarena',
      '8 min (2.5\u00a0km)',
      'Lo Marcoleta, Quilicura',
      '7\u00a0min (2.2\u00a0km)',
      'Pje. Estación Lautaro 0242, Quilicura',
      'Aceptar',
    ];

    const durations = parseTripDurations(macarenaNodes);
    expect(durations).toEqual({
      pickupMinutes: 8,
      tripMinutes: 7,
      totalMinutes: 15,
    });

    const offer = parseOfferFromTextNodes(macarenaNodes, {
      includePickupDistance: true,
    });
    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS);
    expect(evalRes.totalMinutes).toBe(15);
    expect(evalRes.durationTier).toBe('M');
    expect(evalRes.durationTone).toBe('YELLOW');
    expect(evalRes.rateClpPerHour).toBe(9228);
    expect(evalRes.hourlyTone).toBe('RED');
  });

  it('clasifica viajes cortos (< 15 min) como S y calcula CLP/h en verde', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,200',
        'Pago con tarjeta',
        '3 min (900 m)',
        'Lo Marcoleta, Quilicura',
        '9 min (3.1 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS);
    expect(offer.pickupMinutes).toBe(3);
    expect(offer.tripMinutes).toBe(9);
    expect(evalRes.totalMinutes).toBe(12);
    expect(evalRes.durationTier).toBe('S');
    expect(evalRes.durationTone).toBe('GREEN');
    expect(evalRes.rateClpPerHour).toBe(16000);
    expect(evalRes.hourlyTone).toBe('GREEN');
    expect(evalRes.light).toBe('GREEN');
  });

  it('soporta formatos con hora (1 h 10 min) y clasifica como L (> 22 min)', () => {
    const durations = parseTripDurations([
      'UberX',
      'CLP18,500',
      '5 min (1.8 km)',
      'Quilicura',
      '1 h 10 min (42.5 km)',
      'Aeropuerto',
    ]);

    expect(durations).toEqual({
      pickupMinutes: 5,
      tripMinutes: 70,
      totalMinutes: 75,
    });
  });

  it('mantiene CLP/h estrictamente informativo sin cambiar el semáforo VERDE ni auto-rechazar', () => {
    // Viaje con taco: buen $/km ($600/km en 4 km = $2.400) pero 25 min -> $5.760/h y L
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP2,400',
        'Pago con tarjeta',
        '5 min (1.0 km)',
        'Lo Marcoleta, Quilicura',
        '20 min (3.0 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, {
      ...DEFAULT_SETTINGS,
      autoRejectEnabled: true,
      redAutoRejectSeconds: 3,
      minRateClpPerKm: 500,
      minRateClpPerHour: 12000,
    });

    expect(evalRes.light).toBe('GREEN');
    expect(evalRes.autoRejectDelaySec).toBeNull();
    expect(evalRes.durationTier).toBe('L');
    expect(evalRes.durationTone).toBe('RED');
    expect(evalRes.rateClpPerHour).toBe(5760);
    expect(evalRes.hourlyTone).toBe('RED');
    expect(evalRes.tariffTone).toBe('GREEN');
  });

  it('maneja ofertas sin minutos de forma segura (UNKNOWN / NEUTRAL)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        '$2.400',
        '5,0 km de viaje',
        'Av. Lo Cruzat 0350, Quilicura',
        'Mall Arauco Quilicura',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS);
    expect(evalRes.totalMinutes).toBeNull();
    expect(evalRes.rateClpPerHour).toBeNull();
    expect(evalRes.durationTier).toBe('UNKNOWN');
    expect(evalRes.hourlyTone).toBe('NEUTRAL');
    expect(evalRes.durationTone).toBe('NEUTRAL');
  });

  it('mapea los 3 chips KPI en el payload del HUD nativo', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,200',
        'Pago con tarjeta',
        '3 min (0.9 km)',
        'Lo Marcoleta, Quilicura',
        '9 min (3.1 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, DEFAULT_SETTINGS);
    const payload = buildOverlayPayload(offer, evalRes, {
      autoHideMs: 8000,
      dryRun: true,
      targetPackage: 'com.ubercab.driver',
    });

    expect(payload.tariffValue).toBe('$800/km');
    expect(payload.tariffTone).toBe('GREEN');
    expect(payload.hourlyValue).toBe('$16.000/h');
    expect(payload.hourlyTone).toBe('GREEN');
    expect(payload.durationValue).toBe('S · 12m');
    expect(payload.durationSub).toBe('Rec 3 + 9m');
    expect(payload.durationTone).toBe('GREEN');
  });

  it('silencia a NEUTRAL todas las cápsulas cuando el viaje es ROJO (rechazo)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,200',
        'Efectivo',
        '3 min (0.9 km)',
        'Lo Marcoleta, Quilicura',
        '9 min (3.1 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalRes = evaluateOffer(offer, {
      ...DEFAULT_SETTINGS,
      cashFilterEnabled: true,
    });

    expect(evalRes.light).toBe('RED');
    expect(evalRes.rateClpPerKm).toBe(800);
    expect(evalRes.rateClpPerHour).toBe(16000);
    expect(evalRes.durationTier).toBe('S');
    expect(evalRes.tariffTone).toBe('NEUTRAL');
    expect(evalRes.hourlyTone).toBe('NEUTRAL');
    expect(evalRes.durationTone).toBe('NEUTRAL');

    const payload = buildOverlayPayload(offer, evalRes, {
      autoHideMs: 8000,
      dryRun: true,
      targetPackage: 'com.ubercab.driver',
    });
    expect(payload.tariffTone).toBe('NEUTRAL');
    expect(payload.hourlyTone).toBe('NEUTRAL');
    expect(payload.durationTone).toBe('NEUTRAL');
  });
});
