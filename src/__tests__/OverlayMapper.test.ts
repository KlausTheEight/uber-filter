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

  it('parsea y arma overlay con countdown para Uber Priority real (Santiago Centro)', () => {
    const offer = parseOfferFromTextNodes(
      [
        'Uber Priority',
        'Exclusivo',
        'CLP6,716',
        'CLP405/km est.',
        'Pago con tarjeta',
        '4.76',
        'gloria',
        '+CLP940.00 incluido para inicio de viaje prioritario',
        '6 min (1.9\u00A0km)',
        'Pasaje Teno, Quilicura',
        '21\u00A0min (14.7\u00A0km)',
        'Padre Miguel de Olivares 1625, Barrio Parque Almagro, Santiago Centro',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    expect(isOfferCandidate(offer)).toBe(true);
    expect(offer.priceClp).toBe(6716);
    expect(offer.totalKm).toBe(16.6);
    expect(offer.originText).toBe('Pasaje Teno, Quilicura');

    const evaluation = evaluateOffer(
      offer,
      {...DEFAULT_SETTINGS, autoRejectEnabled: true, dryRunMode: true},
      {now: new Date(2026, 10, 28, 15, 11, 0)},
    );
    const payload = buildOverlayPayload(offer, evaluation, {
      autoHideMs: 12000,
      dryRun: true,
      targetPackage: 'com.ubercab.driver',
    });

    expect(payload.light).toBe('RED');
    expect(payload.badge).toBe('UBERFILTER · ROJO');
    expect(payload.headline).toContain('FUERA DE ZONA');
    expect(payload.autoRejectDelaySec).toBe(5);
    expect(payload.dryRun).toBe(true);
    expect(payload.offerHash).toBe(offer.offerHash);
  });

  it('extiende autoHideMs para que el banner no desaparezca antes de un timer AMARILLO (15s)', () => {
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
    const evaluation = evaluateOffer(
      offer,
      {
        ...DEFAULT_SETTINGS,
        autoRejectEnabled: true,
        redAutoRejectSeconds: 5,
        yellowAutoRejectSeconds: 15,
        enableYellowAutoReject: true,
      },
      {now: new Date(2026, 10, 28, 15, 0, 0)},
    );

    const payload = buildOverlayPayload(offer, evaluation, {
      autoHideMs: 12000,
      dryRun: false,
    });

    expect(payload.light).toBe('YELLOW');
    expect(payload.autoRejectDelaySec).toBe(15);
    expect(payload.autoHideMs).toBe(20000);
    expect(payload.dryRun).toBe(false);
  });

  it('no envía countdown cuando el resultado es GREEN', () => {
    const offer = parseOfferFromTextNodes(
      UBER_SNAPSHOTS.quilicuraCardGoodRate,
      {includePickupDistance: true},
    );
    const evaluation = evaluateOffer(
      offer,
      {...DEFAULT_SETTINGS, autoRejectEnabled: true},
      {now: new Date(2026, 10, 28, 15, 0, 0)},
    );

    const payload = buildOverlayPayload(offer, evaluation);

    expect(payload.light).toBe('GREEN');
    expect(payload.autoRejectDelaySec).toBe(0);
  });

  it('bloquea overlay en pantallas de Inicio y Ganancias de Uber aunque tengan montos CLP', () => {
    const nodes = ['Inicio', 'Ganancias', 'CLP 15,200', 'HOY', 'Conectarse'];
    const offer = parseOfferFromTextNodes(nodes, {includePickupDistance: true});

    expect(offer.priceClp).toBe(15200);
    expect(
      isOfferCandidate(offer, {
        packageName: 'com.ubercab.driver',
        textNodes: nodes,
      }),
    ).toBe(false);
  });

  it('permite overlay en tarjeta real de Uber aunque falte distancia si está el botón Aceptar', () => {
    const nodes = ['UberX', 'CLP3,308', 'Pago con tarjeta', 'Aceptar'];
    const offer = parseOfferFromTextNodes(nodes, {includePickupDistance: true});

    expect(
      isOfferCandidate(offer, {
        packageName: 'com.ubercab.driver',
        textNodes: nodes,
      }),
    ).toBe(true);
  });
});
