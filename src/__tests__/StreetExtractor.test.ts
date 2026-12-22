import {InMemoryStorage} from '../data/settingsStore';
import {ZoneOverridesStore} from '../data/zoneOverridesStore';
import {
  extractStreetFromAddress,
  inspectAddressZoneStatus,
} from '../domain/parser/StreetExtractor';
import {DEFAULT_RED_ZONES} from '../domain/rules/RedZoneRule';

describe('StreetExtractor e inspección para Historial (Sub-tanda 4.2b)', () => {
  it('limpia numeración, comuna, S/N y esquinas de direcciones reales de Uber', () => {
    expect(
      extractStreetFromAddress('Pje. Estación Lautaro 0242, Quilicura'),
    ).toBe('Pje. Estación Lautaro');
    expect(
      extractStreetFromAddress(
        'Volcán Episcacha 1420-A, Quilicura, Región Metropolitana',
      ),
    ).toBe('Volcán Episcacha');
    expect(
      extractStreetFromAddress('Pasaje Los Álamos #450 Casa 2, Quilicura'),
    ).toBe('Pasaje Los Álamos');
    expect(
      extractStreetFromAddress('Av. Américo Vespucio Norte S/N, Quilicura'),
    ).toBe('Av. Américo Vespucio Norte');
    expect(
      extractStreetFromAddress('San Luis Norte esq. Las Torres, Quilicura'),
    ).toBe('San Luis Norte');
    expect(extractStreetFromAddress('1234, Quilicura')).toBeNull();
  });

  it('detecta coincidencia en Zona Roja base y refleja su exclusión inmediata', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);

    const firstZone = DEFAULT_RED_ZONES.find(
      z => z.enabled && z.streets.length > 0,
    );
    expect(firstZone).toBeDefined();
    const sampleStreet = firstZone!.streets[0];
    const fakeAddress = `${sampleStreet} 123, Quilicura`;

    const before = inspectAddressZoneStatus(fakeAddress, store.load());
    expect(before.redMatchedValue).toBeTruthy();

    const afterExclude = store.excludeRedStreet(before.redMatchedValue!);
    const after = inspectAddressZoneStatus(fakeAddress, afterExclude);
    expect(after.redMatchedValue).toBeNull();
  });

  it('refleja al instante calles personalizadas agregadas a Azul y movidas a Roja', () => {
    const storage = new InMemoryStorage();
    const store = new ZoneOverridesStore(storage);
    const addr = 'Pasaje Los Álamos 450, Quilicura';

    const blueOverrides = store.addBlueStreet('Pasaje Los Álamos');
    const blueStatus = inspectAddressZoneStatus(addr, blueOverrides);
    expect(blueStatus.redMatchedValue).toBeNull();
    expect(blueStatus.blueMatchedValue).toBeTruthy();

    const redOverrides = store.addRedStreet('Pasaje Los Álamos');
    const redStatus = inspectAddressZoneStatus(addr, redOverrides);
    expect(redStatus.redMatchedValue).toBeTruthy();
    expect(redStatus.blueMatchedValue).toBeNull();
  });
});
