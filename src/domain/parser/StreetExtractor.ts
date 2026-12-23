import {DEFAULT_SETTINGS} from '../../data/settingsStore';
import {
  applyBlueZoneOverrides,
  applyRedZoneOverrides,
  ZoneOverrides,
} from '../../data/zoneOverridesStore';
import {
  BlueZoneConfig,
  DEFAULT_BLUE_ZONES,
  evaluateBlueZoneRule,
} from '../rules/BlueZoneRule';
import {
  DEFAULT_RED_ZONES,
  evaluateRedZoneRule,
  RedZoneConfig,
} from '../rules/RedZoneRule';
import {ParsedOffer} from '../types';
import {parseOfferFromTextNodes} from './OfferParser';

export interface AddressZoneStatus {
  cleanedStreet: string | null;
  cleanedSector: string | null;
  redMatchedValue: string | null;
  redZoneName: string | null;
  blueMatchedValue: string | null;
  blueZoneName: string | null;
}

export interface InspectAddressOptions {
  baseRedZones?: RedZoneConfig[];
  baseBlueZones?: BlueZoneConfig[];
}

const IGNORED_SECTOR_REGEX =
  /^(?:chile|region\b|región\b|rm\b|santiago\s+metropolitan|\d{5,8}$)/i;

/**
 * Extrae un nombre de calle limpio desde una dirección de Uber Driver.
 * Ej: "Pje. Estación Lautaro 0242, Quilicura" -> "Pje. Estación Lautaro"
 */
export function extractStreetFromAddress(
  rawAddress: string | null | undefined,
): string | null {
  if (!rawAddress || !rawAddress.trim()) {
    return null;
  }

  const normalizedSpaces = rawAddress.replace(/[\s\u00a0]+/g, ' ').trim();
  let first = normalizedSpaces.split(',')[0]?.trim() ?? '';
  if (!first) {
    return null;
  }

  first = first.replace(/\s*\([^)]*\)\s*$/, '').trim();
  first = first.replace(/\s+(?:esq\.?|esquina|con)\s+.*$/i, '').trim();
  first = first
    .replace(
      /\s+(?:s\s*\/\s*n|(?:#|n[°ºo]\.?|nro\.?)\s*\d+[a-z0-9\-/]*|\d+[a-z]?(?:[-/][a-z0-9]+)?)(?:\s+(?:depto|dpto|casa|block|torre|local|of)\.?\s*[a-z0-9\-]+)*\s*$/i,
      '',
    )
    .trim();
  first = first.replace(/[\s\-–—.,;:]+$/, '').trim();

  if (first.length < 3 || /^\d+$/.test(first)) {
    return null;
  }

  return first;
}

/**
 * Extrae la comuna o sector principal después de la primera coma (útil en todo Chile).
 * Ej: "Av. Santa Rosa 12500, La Pintana" -> "La Pintana"
 * Ej: "Av. Playa Ancha 450, Cerro Playa Ancha, Valparaíso" -> "Cerro Playa Ancha"
 */
export function extractSectorFromAddress(
  rawAddress: string | null | undefined,
): string | null {
  if (!rawAddress || !rawAddress.trim()) {
    return null;
  }
  const parts = rawAddress
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);

  if (parts.length < 2) {
    return null;
  }

  for (const seg of parts.slice(1)) {
    const cleaned = seg.replace(/\s+\d{5,8}$/, '').trim();
    if (
      cleaned.length >= 4 &&
      !/^\d+$/.test(cleaned) &&
      !IGNORED_SECTOR_REGEX.test(cleaned)
    ) {
      return cleaned;
    }
  }

  return null;
}

/**
 * Evalúa una dirección puntual contra las Zonas Rojas y Azules efectivas (base + overrides)
 * para saber si ya coincide y obtener el término exacto a excluir si el usuario lo desea.
 */
export function inspectAddressZoneStatus(
  addressText: string | null | undefined,
  zoneOverrides?: ZoneOverrides | null,
  options: InspectAddressOptions = {},
): AddressZoneStatus {
  const cleanedStreet = extractStreetFromAddress(addressText);
  const cleanedSector = extractSectorFromAddress(addressText);
  if (!addressText || !addressText.trim()) {
    return {
      cleanedStreet,
      cleanedSector,
      redMatchedValue: null,
      redZoneName: null,
      blueMatchedValue: null,
      blueZoneName: null,
    };
  }

  const syntheticOffer: ParsedOffer = {
    ...parseOfferFromTextNodes([], {includePickupDistance: true}),
    originText: addressText,
    destinationText: null,
  };

  const activeSettings = {
    ...DEFAULT_SETTINGS,
    redZonesEnabled: true,
    blueZonesEnabled: true,
  };

  const baseRed = options.baseRedZones ?? DEFAULT_RED_ZONES;
  const baseBlue = options.baseBlueZones ?? DEFAULT_BLUE_ZONES;

  const redZones = applyRedZoneOverrides(baseRed, zoneOverrides);
  const blueZones = applyBlueZoneOverrides(baseBlue, zoneOverrides);

  const redEval = evaluateRedZoneRule(syntheticOffer, activeSettings, {
    redZones,
  });
  const blueEval = evaluateBlueZoneRule(syntheticOffer, activeSettings, {
    blueZones,
  });

  const redMatch =
    redEval.originMatch && redEval.originMatch.matchedBy !== 'POLYGON'
      ? redEval.originMatch
      : null;
  const blueMatch =
    blueEval.originMatch && blueEval.originMatch.matchedBy !== 'POLYGON'
      ? blueEval.originMatch
      : null;

  return {
    cleanedStreet,
    cleanedSector,
    redMatchedValue: redMatch?.matchedValue ?? null,
    redZoneName: redMatch?.zoneName ?? null,
    blueMatchedValue: blueMatch?.matchedValue ?? null,
    blueZoneName: blueMatch?.zoneName ?? null,
  };
}
