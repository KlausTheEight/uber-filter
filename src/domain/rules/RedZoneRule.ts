import rawRedZones from '../../assets/geojson/red_zones.json';
import {GeoPoint} from '../geo/PolygonEvaluator';
import {normalizeAddress} from '../parser/AddressNormalizer';
import {AppSettings, ParsedOffer} from '../types';
import {detectCommuneFromAddress} from './WorkZoneRule';

export type RedZoneReasonCode =
  | 'RED_ZONE_ORIGIN'
  | 'RED_ZONE_DESTINATION'
  | 'RED_ZONE_BOTH';

export interface RedZoneConfig {
  id: string;
  name: string;
  commune: string;
  enabled: boolean;
  keywords: string[];
  streets: string[];
  polygon: number[][];
}

export interface RedZoneMatch {
  zoneId: string;
  zoneName: string;
  matchedBy: 'POLYGON' | 'STREET' | 'KEYWORD';
  matchedValue: string;
}

export interface RedZoneEvaluation {
  blocked: boolean;
  reason: RedZoneReasonCode | null;
  originMatch: RedZoneMatch | null;
  destinationMatch: RedZoneMatch | null;
}

export interface RedZoneContext {
  redZones?: RedZoneConfig[];
  originPoint?: GeoPoint | null;
  destinationPoint?: GeoPoint | null;
}

export const DEFAULT_RED_ZONES: RedZoneConfig[] =
  rawRedZones as RedZoneConfig[];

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

export function isPointInPolygonRing(
  point: GeoPoint,
  ring: number[][],
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const denom = yj - yi || 1e-12;
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / denom + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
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
  normalizedRedStreet: string,
): boolean {
  if (matchesNormalizedPhrase(normalizedStreetPart, normalizedRedStreet)) {
    return true;
  }

  if (!normalizedStreetPart.startsWith('avenida ')) {
    const stripped = normalizedRedStreet.match(/^(?:pasaje|calle)\s+(.+)$/);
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
  zones: RedZoneConfig[],
): RedZoneMatch | null {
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

export function getRedZonesSummary(
  zones: RedZoneConfig[] = DEFAULT_RED_ZONES,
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

export function evaluateRedZoneRule(
  offer: Pick<ParsedOffer, 'originText' | 'destinationText'>,
  settings: Pick<AppSettings, 'redZonesEnabled'>,
  context: RedZoneContext = {},
): RedZoneEvaluation {
  if (!settings.redZonesEnabled) {
    return {
      blocked: false,
      reason: null,
      originMatch: null,
      destinationMatch: null,
    };
  }

  const zones = context.redZones ?? DEFAULT_RED_ZONES;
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
      blocked: true,
      reason: 'RED_ZONE_BOTH',
      originMatch,
      destinationMatch,
    };
  }
  if (originMatch) {
    return {
      blocked: true,
      reason: 'RED_ZONE_ORIGIN',
      originMatch,
      destinationMatch: null,
    };
  }
  if (destinationMatch) {
    return {
      blocked: true,
      reason: 'RED_ZONE_DESTINATION',
      originMatch: null,
      destinationMatch,
    };
  }

  return {
    blocked: false,
    reason: null,
    originMatch: null,
    destinationMatch: null,
  };
}
