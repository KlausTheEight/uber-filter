import {
  OfferHistoryEntry,
  OfferHistoryStore,
} from '../data/offerHistoryStore';
import {InMemoryStorage} from '../data/settingsStore';

function makeEntry(
  offerHash: string,
  priceClp: number,
  timestampMs = 1765140000000,
): OfferHistoryEntry {
  return {
    offerHash,
    timestampMs,
    light: 'GREEN',
    rateClpPerKm: 1000,
    priceClp,
    totalKm: 3.0,
    isCash: false,
    originText: 'Lo Marcoleta, Quilicura',
    destinationText: 'Mall Arauco Quilicura',
    primaryReason: 'OK',
    allReasons: ['OK'],
    displayHeadline: '$1.000/km · ACEPTAR',
    displaySubline: 'Quilicura OK · 3 km',
    packageName: 'com.ubercab.driver',
  };
}

describe('OfferHistoryStore', () => {
  it('deduplica eventos consecutivos del mismo offerHash y respeta el máximo', () => {
    const store = new OfferHistoryStore(new InMemoryStorage(), 3);

    store.record(makeEntry('hash_1', 3000, 1000));
    store.record(makeEntry('hash_1', 3000, 1500));
    expect(store.getAll()).toHaveLength(1);
    expect(store.getAll()[0].timestampMs).toBe(1500);

    store.record(makeEntry('hash_2', 4000, 2000));
    store.record(makeEntry('hash_3', 5000, 3000));
    store.record(makeEntry('hash_4', 6000, 4000));

    const items = store.getAll();
    expect(items).toHaveLength(3);
    expect(items.map(i => i.offerHash)).toEqual(['hash_4', 'hash_3', 'hash_2']);

    store.clear();
    expect(store.getAll()).toEqual([]);
  });
});
