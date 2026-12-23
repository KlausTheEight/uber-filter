import {
  getBaseBlueZonesForEdition,
  getBaseRedZonesForEdition,
  getDefaultSettingsForEdition,
  getEditionConfig,
} from '../config/editionConfig';
import {InMemoryStorage} from '../data/settingsStore';
import {
  parseZoneOverridesImport,
  ZoneOverridesStore,
} from '../data/zoneOverridesStore';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {
  extractSectorFromAddress,
  inspectAddressZoneStatus,
} from '../domain/parser/StreetExtractor';
import {DEFAULT_RED_ZONES} from '../domain/rules/RedZoneRule';
import {evaluateOffer} from '../domain/RulesEngine';

describe('Modo Multi-Chile · Pulso Ruta (Sub-tanda 5.2)', () => {
  const pubEdition = getEditionConfig('publico');
  const pubSettings = getDefaultSettingsForEdition(pubEdition);
  const pubBaseRed = getBaseRedZonesForEdition(pubEdition);
  const pubBaseBlue = getBaseBlueZonesForEdition(pubEdition);

  it('acepta viajes en cualquier región de Chile y muestra Tarifa OK sin mencionar Quilicura', () => {
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,600',
        'Pago con tarjeta',
        '4 min (1.0 km)',
        "Av. O'Higgins 450, Concepción",
        '10 min (3.5 km)',
        'Mall Plaza Trébol, Talcahuano',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const res = evaluateOffer(offer, pubSettings, {
      useDefaultBaseZones: false,
    });

    expect(res.light).toBe('GREEN');
    expect(res.displaySubline).toBe('Tarifa OK · 4.5 km');
    expect(res.displaySubline).not.toContain('Quilicura');
  });

  it('no aplica las zonas base de Quilicura en edición pública salvo que el usuario las agregue', () => {
    expect(pubBaseRed).toHaveLength(0);
    expect(pubBaseBlue).toHaveLength(0);

    const quilicuraRedStreet = DEFAULT_RED_ZONES[0].streets[0];
    const offer = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP3,200',
        'Pago con tarjeta',
        '3 min (0.8 km)',
        'Av. Providencia 1000, Providencia',
        '8 min (3.2 km)',
        `${quilicuraRedStreet} 250, Quilicura`,
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const res = evaluateOffer(offer, pubSettings, {
      useDefaultBaseZones: false,
    });
    expect(res.light).toBe('GREEN');
  });

  it('permite bloquear comunas, sectores o calles de todo Chile (Roja y Azul)', () => {
    const store = new ZoneOverridesStore(
      new InMemoryStorage(),
      pubBaseRed,
      pubBaseBlue,
    );
    store.addRedStreet('Cerro Playa Ancha');
    store.addRedStreet('La Pintana');
    const overrides = store.addBlueStreet('San Pedro de la Paz');

    const offerValpo = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP4,200',
        'Pago con tarjeta',
        '4 min (1.0 km)',
        'Av. Argentina 800, Valparaíso',
        '11 min (4.0 km)',
        'Av. Gran Bretaña 200, Cerro Playa Ancha, Valparaíso',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalValpo = evaluateOffer(offerValpo, pubSettings, {
      zoneOverrides: overrides,
      useDefaultBaseZones: false,
    });
    expect(evalValpo.light).toBe('RED');
    expect(evalValpo.primaryReason).toBe('RED_ZONE_DESTINATION');

    const statusValpo = inspectAddressZoneStatus(
      'Av. Gran Bretaña 200, Cerro Playa Ancha, Valparaíso',
      overrides,
      {baseRedZones: pubBaseRed, baseBlueZones: pubBaseBlue},
    );
    expect(statusValpo.redMatchedValue).toBe('cerro playa ancha');
    expect(statusValpo.cleanedSector).toBe('Cerro Playa Ancha');

    // $2.800 en 4 km = $700/km (cumple $500 base pero bajo $875/km Azul -> BLUE)
    const offerConce = parseOfferFromTextNodes(
      [
        'UberX',
        'CLP2,800',
        'Pago con tarjeta',
        '4 min (1.0 km)',
        'Plaza Independencia, Concepción',
        '10 min (3.0 km)',
        'Av. Pedro Aguirre Cerda 500, San Pedro de la Paz',
        'Aceptar',
      ],
      {includePickupDistance: true},
    );

    const evalConce = evaluateOffer(offerConce, pubSettings, {
      zoneOverrides: overrides,
      useDefaultBaseZones: false,
    });
    expect(evalConce.light).toBe('BLUE');
  });

  it('extrae sector/comuna de direcciones chilenas ignorando región y país', () => {
    expect(
      extractSectorFromAddress('Av. Santa Rosa 12500, La Pintana'),
    ).toBe('La Pintana');
    expect(
      extractSectorFromAddress('Av. Argentina 1200, Valparaíso 2340000, Chile'),
    ).toBe('Valparaíso');
    expect(
      extractSectorFromAddress('Av. Providencia 1200, Región Metropolitana, Chile'),
    ).toBeNull();
  });

  it('importa JSON de zonas incluso pegado desde WhatsApp en modo MERGE y REPLACE', () => {
    const store = new ZoneOverridesStore(new InMemoryStorage(), [], []);
    store.addRedStreet('Hualpén');

    const whatsappMsg = [
      'Te comparto mis zonas de Pulso Ruta:',
      '```json',
      '{"redAdded": ["Bajos de Mena", "La Pintana"], "blueAdded": ["Lo Campino", "Hualpen"]}',
      '```',
      'Copia y pega en Importar!',
    ].join('\n');

    const merged = store.importFromJson(whatsappMsg, 'MERGE');
    expect(merged.ok).toBe(true);
    expect(merged.overrides?.redAdded).toEqual([
      'Hualpén',
      'Bajos de Mena',
      'La Pintana',
    ]);
    // Prioridad Roja > Azul: Hualpén ya estaba en Roja, no debe quedar duplicada en Azul
    expect(merged.overrides?.blueAdded).toEqual(['Lo Campino']);

    const replaced = store.importFromJson(
      '{"redAdded": ["Solo Esta"], "blueAdded": []}',
      'REPLACE',
    );
    expect(replaced.ok).toBe(true);
    expect(replaced.overrides?.redAdded).toEqual(['Solo Esta']);
    expect(replaced.overrides?.blueAdded).toEqual([]);

    expect(parseZoneOverridesImport('texto sin json').ok).toBe(false);
    expect(parseZoneOverridesImport('{"foo": 123}').ok).toBe(false);
  });
});
