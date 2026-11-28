import {DEFAULT_SETTINGS} from '../data/settingsStore';
import {buildOverlayPayload, isOfferCandidate} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';
import {UBER_SNAPSHOTS} from './fixtures/uberScreenSnapshots';

describe('OverlayMapper', () => {
  it('descarta pantallas sin precio ni distancia (mapa libre de Uber y Keep)', () => {
    const uberIdleMap = parseOfferFromTextNodes(
      [
        'Inicio',
        'CLP\u00A00',
        'Buscando solicitud de viaje',
        'Hoja de ruta',
        '+CLP\u00A02,600',
        '1-5 min',
      ],
      {includePickupDistance: true},
    );

    expect(isOfferCandidate(uberIdleMap)).toBe(false);
    expect(uberIdleMap.originText).toBeNull();
    expect(uberIdleMap.destinationText).toBeNull();
  });

  it('parsea y arma overlay para captura real de Uber (CLP14,830 Puente Alto)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'Exclusivo',
        'CLP14,830',
        'CLP373/km est.',
        'Pago con tarjeta',
        '4.88',
        '+CLP550.00 incluido',
        'Cata',
        '4 min (1.0\u00A0km)',
        'Lenga, Quilicura',
        '52\u00A0min (38.8\u00A0km)',
        'Volcán Tronador 3686, Puente Alto',
        'Viaje largo (35+\u00A0min)',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    expect(isOfferCandidate(offer)).toBe(true);
    expect(offer.priceClp).toBe(14830);
    expect(offer.totalKm).toBe(39.8);
    expect(offer.originText).toBe('Lenga, Quilicura');
    expect(offer.destinationText).toBe('Volcán Tronador 3686, Puente Alto');

    const evaluation = evaluateOffer(offer, DEFAULT_SETTINGS, {
      now: new Date(2026, 10, 28, 14, 10, 0),
    });
    const payload = buildOverlayPayload(offer, evaluation, 12000);

    expect(payload.light).toBe('RED');
    expect(payload.badge).toBe('UBERFILTER · ROJO');
    expect(payload.headline).toContain('FUERA DE ZONA');
    expect(payload.meta).toBe('$14830 · 39.8 km · Tarjeta');
  });

  it('construye payload de overlay para efectivo en horario nocturno', () => {
    const offer = parseOfferFromTextNodes(
      UBER_SNAPSHOTS.quilicuraCashStandard,
      {includePickupDistance: true},
    );
    const evaluation = evaluateOffer(offer, DEFAULT_SETTINGS, {
      now: new Date(2026, 10, 25, 22, 0, 0),
    });

    const payload = buildOverlayPayload(offer, evaluation, 10000);

    expect(payload.light).toBe('RED');
    expect(payload.headline).toContain('EFECTIVO');
    expect(payload.autoHideMs).toBe(10000);
  });
});
