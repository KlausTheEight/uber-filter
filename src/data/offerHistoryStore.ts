import {
  MetricTone,
  RuleReasonCode,
  TrafficLight,
  TripDurationTier,
} from '../domain/types';
import {KeyValueStorage} from './settingsStore';

export const HISTORY_STORAGE_KEY = 'uberfilter.history.v1';
export const MAX_HISTORY_ITEMS = 20;

export interface OfferHistoryEntry {
  offerHash: string;
  timestampMs: number;
  light: TrafficLight;
  rateClpPerKm: number | null;
  rateClpPerHour?: number | null;
  totalMinutes?: number | null;
  durationTier?: TripDurationTier;
  hourlyTone?: MetricTone;
  durationTone?: MetricTone;
  priceClp: number | null;
  totalKm: number | null;
  isCash: boolean;
  originText: string | null;
  destinationText: string | null;
  primaryReason: RuleReasonCode;
  allReasons: RuleReasonCode[];
  displayHeadline: string;
  displaySubline: string;
  packageName: string;
}

export class OfferHistoryStore {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly maxItems: number = MAX_HISTORY_ITEMS,
  ) {}

  getAll(): OfferHistoryEntry[] {
    const raw = this.storage.getString(HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as OfferHistoryEntry[]) : [];
    } catch {
      return [];
    }
  }

  record(entry: OfferHistoryEntry): OfferHistoryEntry[] {
    const current = this.getAll();
    let next: OfferHistoryEntry[];

    if (current.length > 0 && current[0].offerHash === entry.offerHash) {
      next = [entry, ...current.slice(1)];
    } else {
      next = [entry, ...current].slice(0, this.maxItems);
    }

    this.storage.set(HISTORY_STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  clear(): OfferHistoryEntry[] {
    this.storage.delete(HISTORY_STORAGE_KEY);
    return [];
  }
}
