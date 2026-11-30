import rawBlueZones from '../../assets/geojson/blue_zones.json';
import {GeoPoint} from '../geo/PolygonEvaluator';
import {normalizeAddress} from '../parser/AddressNormalizer';
import {AppSettings, ParsedOffer} from '../types';
import {isPointInPolygonRing} from './RedZoneRule';
import {detectCommuneFromAddress} from './WorkZoneRule';

export interface BlueZoneConfig {
  id: string;
  name: string;
  commune: string;
  enabled: boolean;
  keywords: string[];
  streets: string[];
  polygon: number[][];
}

export interface BlueZoneMatch {
  zoneId: string;
  zoneName: string;
  matchedBy: 'POLYGON' | 'STREET' | 'KEYWORD';
  matchedValue: string;
}

export interface BlueZoneEvaluation {
  matched: boolean;
  originMatch: BlueZoneMatch | null;
  destinationMatch: BlueZoneMatch | null;
  zoneName: string | null;
  scopeLabel: 'Origen' | 'Destino' | 'Origen y Destino' | null;
}

export interface BlueZoneContext {
  blueZones?: BlueZoneConfig[];
  originPoint?: GeoPoint | null;
  destinationPoint?: GeoPoint | null;
}

export const DEFAULT_BLUE_ZONES: BlueZoneConfig[] =
  rawBlueZones as BlueZoneConfig[];

const GENERIC_CORES = new Set([
  'norte',
  'sur',
  'oriente',
  'poniente',
  'central',
  'nueva',
  'vieja',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesNormalizedPhrase(
  normalizedText: string,
  normalizedPhrase: string,
): boolean {
  if (normalizedPhrase.length < 4) {
    return false;
  }
  const pattern = new RegExp(
    `(?:^|\\s)${escapeRegex(normalizedPhrase)}(?=\\s|$)`,
  );
  return pattern.test(normalizedText);
}

function matchesStreetName(
  normalizedStreetPart: string,
  normalizedBlueStreet: string,
): boolean {
  if (matchesNormalizedPhrase(normalizedStreetPart, normalizedBlueStreet)) {
    return true;
  }

  if (!normalizedStreetPart.startsWith('avenida ')) {
    const stripped = normalizedBlueStreet.match(/^(?:pasaje|calle)\s+(.+)$/);
    if (stripped) {
      const core = stripped[1].trim();
      if (
        core.length >= 6 &&
        !/^\d+$/.test(core) &&
        !GENERIC_CORES.has(core) &&
        matchesNormalizedPhrase(normalizedStreetPart, core)
      ) {
        return true;
      }
    }
  }

  return false;
}

function matchSingleLocation(
  addressText: string | null,
  point: GeoPoint | null | undefined,
  zones: BlueZoneConfig[],
): BlueZoneMatch | null {
  const activeZones = zones.filter(z => z.enabled);
  if (activeZones.length === 0) {
    return null;
  }

  if (point) {
    for (const zone of activeZones) {
      if (zone.polygon.length >= 3 && isPointInPolygonRing(point, zone.polygon)) {
        return {
          zoneId: zone.id,
          zoneName: zone.name,
          matchedBy: 'POLYGON',
          matchedValue: `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`,
        };
      }
    }
  }

  if (!addressText || !addressText.trim()) {
    return null;
  }

  const detectedCommune = detectCommuneFromAddress(addressText);
  const fullNormalized = normalizeAddress(addressText);
  const streetSegment = addressText.split(',')[0] ?? addressText;
  const streetNormalized = normalizeAddress(streetSegment);

  for (const zone of activeZones) {
    if (detectedCommune && zone.commune && detectedCommune !== zone.commune) {
      continue;
    }

    for (const kw of zone.keywords) {
      const normKw = normalizeAddress(kw);
      if (matchesNormalizedPhrase(fullNormalized, normKw)) {
        return {
          zoneId: zone.id,
          zoneName: zone.name,
          matchedBy: 'KEYWORD',
          matchedValue: normKw,
        };
      }
    }

    for (const street of zone.streets) {
      const normStreet = normalizeAddress(street);
      if (matchesStreetName(streetNormalized, normStreet)) {
        return {
          zoneId: zone.id,
          zoneName: zone.name,
          matchedBy: 'STREET',
          matchedValue: normStreet,
        };
      }
    }
  }

  return null;
}

export function computeBlueZoneMinRate(
  minRateClpPerKm: number,
  surchargePercent: number,
): number {
  return Math.round(minRateClpPerKm * (1 + surchargePercent / 100));
}

export function getBlueZonesSummary(
  zones: BlueZoneConfig[] = DEFAULT_BLUE_ZONES,
): {zoneCount: number; streetCount: number} {
  const active = zones.filter(z => z.enabled);
  const uniqueStreets = new Set<string>();
  for (const z of active) {
    for (const s of z.streets) {
      uniqueStreets.add(s);
    }
  }
  return {
    zoneCount: active.length,
    streetCount: uniqueStreets.size,
  };
}

export function evaluateBlueZoneRule(
  offer: Pick<ParsedOffer, 'originText' | 'destinationText'>,
  settings: Pick<AppSettings, 'blueZonesEnabled'>,
  context: BlueZoneContext = {},
): BlueZoneEvaluation {
  if (!settings.blueZonesEnabled) {
    return {
      matched: false,
      originMatch: null,
      destinationMatch: null,
      zoneName: null,
      scopeLabel: null,
    };
  }

  const zones = context.blueZones ?? DEFAULT_BLUE_ZONES;
  const originMatch = matchSingleLocation(
    offer.originText,
    context.originPoint,
    zones,
  );
  const destinationMatch = matchSingleLocation(
    offer.destinationText,
    context.destinationPoint,
    zones,
  );

  if (originMatch && destinationMatch) {
    return {
      matched: true,
      originMatch,
      destinationMatch,
      zoneName: destinationMatch.zoneName,
      scopeLabel: 'Origen y Destino',
    };
  }
  if (originMatch) {
    return {
      matched: true,
      originMatch,
      destinationMatch: null,
      zoneName: originMatch.zoneName,
      scopeLabel: 'Origen',
    };
  }
  if (destinationMatch) {
    return {
      matched: true,
      originMatch: null,
      destinationMatch,
      zoneName: destinationMatch.zoneName,
      scopeLabel: 'Destino',
    };
  }

  return {
    matched: false,
    originMatch: null,
    destinationMatch: null,
    zoneName: null,
    scopeLabel: null,
  };
}
