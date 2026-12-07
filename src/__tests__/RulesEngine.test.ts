import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer, formatRuleReason} from '../domain/RulesEngine';

describe('RulesEngine', () => {
  it('aplica P1 (efectivo ON/OFF) con prioridad máxima y timer ROJO', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP4,000',
        'Efectivo',
        '3 min (1.0 km)',
        'Lo Marcoleta, Quilicura',
        '6 min (2.0 km)',
        'Mall Arauco Quilicura',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const blocked = evaluateOffer(offer, {
      ...DEFAULT_SETTINGS,
      cashFilterEnabled: true,
      autoRejectEnabled: true,
      redAutoRejectSeconds: 3,
    });
    expect(blocked.light).toBe('RED');
    expect(blocked.primaryReason).toBe('CASH_AFTER_HOURS');
    expect(blocked.autoRejectDelaySec).toBe(3);

    const allowed = evaluateOffer(offer, {
      ...DEFAULT_SETTINGS,
      cashFilterEnabled: false,
    });
    expect(allowed.light).toBe('GREEN');
    expect(allowed.primaryReason).toBe('OK');
  });

  it('usa yellowAutoRejectSeconds de forma independiente a redAutoRejectSeconds', () => {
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

    const res = evaluateOffer(offer, {
      ...DEFAULT_SETTINGS,
      minRateClpPerKm: 500,
      autoRejectEnabled: true,
      redAutoRejectSeconds: 3,
      yellowAutoRejectSeconds: 11,
      enableYellowAutoReject: true,
    });

    expect(res.light).toBe('YELLOW');
    expect(res.autoRejectDelaySec).toBe(11);
    expect(formatRuleReason('OUT_OF_WORK_ZONE')).toBe('Fuera de Quilicura');
  });
});
