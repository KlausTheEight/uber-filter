import {DEFAULT_SETTINGS} from '../../data/settingsStore';
import {
  applyBlueZoneOverrides,
  applyRedZoneOverrides,
  ZoneOverrides,
} from '../../data/zoneOverridesStore';
import {
  DEFAULT_BLUE_ZONES,
  evaluateBlueZoneRule,
} from '../rules/BlueZoneRule';
import {
  DEFAULT_RED_ZONES,
  evaluateRedZoneRule,
} from '../rules/RedZoneRule';
import {ParsedOffer} from '../types';
import {parseOfferFromTextNodes} from './OfferParser';

export interface AddressZoneStatus {
  cleanedStreet: string | null;
  redMatchedValue: string | null;
  redZoneName: string | null;
  blueMatchedValue: string | null;
  blueZoneName: string | null;
}

/**
 * Extrae un nombre de calle limpio desde una dirección de Uber Driver.
 * Ej: "Pje. Estación Lautaro 0242, Quilicura" -> "Pje. Estación Lautaro"
 * Ej: "Volcán Episcacha 1420-A, Quilicura, RM" -> "Volcán Episcacha"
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

  // Quita notas entre paréntesis al final
  first = first.replace(/\s*\([^)]*\)\s*$/, '').trim();
  // Quita sufijos de intersección ("esq. ...", "esquina ...", "con ...")
  first = first.replace(/\s+(?:esq\.?|esquina|con)\s+.*$/i, '').trim();
  // Quita numeración, S/N y referencias de casa/depto al final
  first = first
    .replace(
      /\s+(?:s\s*\/\s*n|(?:#|n[°ºo]\.?|nro\.?)\s*\d+[a-z0-9\-/]*|\d+[a-z]?(?:[-/][a-z0-9]+)?)(?:\s+(?:depto|dpto|casa|block|torre|local|of)\.?\s*[a-z0-9\-]+)*\s*$/i,
      '',
    )
    .trim();
  // Quita puntuación residual al cierre
  first = first.replace(/[\s\-–—.,;:]+$/, '').trim();

  if (first.length < 3 || /^\d+$/.test(first)) {
    return null;
  }

  return first;
}

/**
 * Evalúa una dirección puntual contra las Zonas Rojas y Azules efectivas (base + overrides)
 * para saber si ya coincide y obtener el término exacto a excluir si el usuario lo desea.
 */
export function inspectAddressZoneStatus(
  addressText: string | null | undefined,
  zoneOverrides?: ZoneOverrides | null,
): AddressZoneStatus {
  const cleanedStreet = extractStreetFromAddress(addressText);
  if (!addressText || !addressText.trim()) {
    return {
      cleanedStreet,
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

  const redZones = applyRedZoneOverrides(DEFAULT_RED_ZONES, zoneOverrides);
  const blueZones = applyBlueZoneOverrides(DEFAULT_BLUE_ZONES, zoneOverrides);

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
    redMatchedValue: redMatch?.matchedValue ?? null,
    redZoneName: redMatch?.zoneName ?? null,
    blueMatchedValue: blueMatch?.matchedValue ?? null,
    blueZoneName: blueMatch?.zoneName ?? null,
  };
}
