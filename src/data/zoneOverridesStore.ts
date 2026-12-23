import {KeyValueStorage} from './settingsStore';
import {normalizeAddress} from '../domain/parser/AddressNormalizer';
import {
  BlueZoneConfig,
  DEFAULT_BLUE_ZONES,
} from '../domain/rules/BlueZoneRule';
import {
  DEFAULT_RED_ZONES,
  RedZoneConfig,
} from '../domain/rules/RedZoneRule';

export const ZONE_OVERRIDES_STORAGE_KEY = 'uberfilter_zone_overrides_v1';

export interface ZoneOverrides {
  redAdded: string[];
  redExcluded: string[];
  blueAdded: string[];
  blueExcluded: string[];
}

export interface EffectiveZoneSummary {
  zoneCount: number;
  baseStreetCount: number;
  addedCount: number;
  excludedCount: number;
  activeStreetCount: number;
}

export type ZoneImportMode = 'MERGE' | 'REPLACE';

export interface ZoneOverridesImportResult {
  ok: boolean;
  overrides?: ZoneOverrides;
  error?: string;
  addedRedCount: number;
  addedBlueCount: number;
}

export const EMPTY_ZONE_OVERRIDES: ZoneOverrides = {
  redAdded: [],
  redExcluded: [],
  blueAdded: [],
  blueExcluded: [],
};

function cleanStreetLabel(raw: string): string {
  return raw.replace(/[\s\u00a0]+/g, ' ').trim();
}

function dedupeStreetList(items: unknown): string[] {
  if (!Array.isArray(items)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') {
      continue;
    }
    const cleaned = cleanStreetLabel(item);
    const norm = normalizeAddress(cleaned);
    if (!norm || seen.has(norm)) {
      continue;
    }
    seen.add(norm);
    result.push(cleaned);
  }
  return result;
}

function removeStreetByNorm(list: string[], targetNorm: string): string[] {
  return list.filter(item => normalizeAddress(item) !== targetNorm);
}

function hasStreetInZones(
  zones: Array<Pick<RedZoneConfig, 'streets' | 'keywords'>>,
  targetNorm: string,
): boolean {
  return zones.some(
    z =>
      z.streets.some(s => normalizeAddress(s) === targetNorm) ||
      z.keywords.some(k => normalizeAddress(k) === targetNorm),
  );
}

export function sanitizeZoneOverrides(raw: unknown): ZoneOverrides {
  if (!raw || typeof raw !== 'object') {
    return {
      redAdded: [],
      redExcluded: [],
      blueAdded: [],
      blueExcluded: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const redAdded = dedupeStreetList(obj.redAdded);
  const redAddedNorms = new Set(redAdded.map(s => normalizeAddress(s)));
  const redExcluded = dedupeStreetList(obj.redExcluded).filter(
    s => !redAddedNorms.has(normalizeAddress(s)),
  );
  // Prioridad Roja > Azul: una entrada en redAdded no se duplica en blueAdded
  const blueAdded = dedupeStreetList(obj.blueAdded).filter(
    s => !redAddedNorms.has(normalizeAddress(s)),
  );
  const blueAddedNorms = new Set(blueAdded.map(s => normalizeAddress(s)));
  const blueExcluded = dedupeStreetList(obj.blueExcluded).filter(
    s => !blueAddedNorms.has(normalizeAddress(s)),
  );

  return {
    redAdded,
    redExcluded,
    blueAdded,
    blueExcluded,
  };
}

export function applyRedZoneOverrides(
  baseZones: RedZoneConfig[],
  overrides?: ZoneOverrides | null,
): RedZoneConfig[] {
  if (!overrides) {
    return baseZones;
  }
  const excludedNorms = new Set(
    overrides.redExcluded
      .map(s => normalizeAddress(s))
      .filter(Boolean),
  );

  const resolved = baseZones.map(zone => ({
    ...zone,
    streets: zone.streets.filter(
      s => !excludedNorms.has(normalizeAddress(s)),
    ),
    keywords: zone.keywords.filter(
      k => !excludedNorms.has(normalizeAddress(k)),
    ),
  }));

  const customStreets = dedupeStreetList(overrides.redAdded).filter(
    s => !excludedNorms.has(normalizeAddress(s)),
  );

  const normalizedCustom = customStreets
    .map(s => normalizeAddress(s))
    .filter(Boolean);

  if (normalizedCustom.length > 0) {
    // commune='' + keywords & streets: funciona con calles y comunas/sectores en todo Chile
    resolved.push({
      id: 'custom_red_overrides',
      name: 'Personalizada (Roja)',
      commune: '',
      enabled: true,
      keywords: normalizedCustom,
      streets: normalizedCustom,
      polygon: [],
    });
  }

  return resolved;
}

export function applyBlueZoneOverrides(
  baseZones: BlueZoneConfig[],
  overrides?: ZoneOverrides | null,
): BlueZoneConfig[] {
  if (!overrides) {
    return baseZones;
  }
  const excludedNorms = new Set(
    overrides.blueExcluded
      .map(s => normalizeAddress(s))
      .filter(Boolean),
  );

  const resolved = baseZones.map(zone => ({
    ...zone,
    streets: zone.streets.filter(
      s => !excludedNorms.has(normalizeAddress(s)),
    ),
    keywords: zone.keywords.filter(
      k => !excludedNorms.has(normalizeAddress(k)),
    ),
  }));

  const customStreets = dedupeStreetList(overrides.blueAdded).filter(
    s => !excludedNorms.has(normalizeAddress(s)),
  );

  const normalizedCustom = customStreets
    .map(s => normalizeAddress(s))
    .filter(Boolean);

  if (normalizedCustom.length > 0) {
    resolved.push({
      id: 'custom_blue_overrides',
      name: 'Personalizada (Azul)',
      commune: '',
      enabled: true,
      keywords: normalizedCustom,
      streets: normalizedCustom,
      polygon: [],
    });
  }

  return resolved;
}

function countUniqueStreets(
  zones: Array<Pick<RedZoneConfig, 'enabled' | 'streets'>>,
): number {
  const unique = new Set<string>();
  for (const z of zones) {
    if (!z.enabled) {
      continue;
    }
    for (const s of z.streets) {
      const norm = normalizeAddress(s);
      if (norm) {
        unique.add(norm);
      }
    }
  }
  return unique.size;
}

export function getEffectiveRedZonesSummary(
  overrides?: ZoneOverrides | null,
  baseZones: RedZoneConfig[] = DEFAULT_RED_ZONES,
): EffectiveZoneSummary {
  const effective = applyRedZoneOverrides(baseZones, overrides);
  return {
    zoneCount: baseZones.filter(z => z.enabled).length,
    baseStreetCount: countUniqueStreets(baseZones),
    addedCount: overrides?.redAdded.length ?? 0,
    excludedCount: overrides?.redExcluded.length ?? 0,
    activeStreetCount: countUniqueStreets(effective),
  };
}

export function getEffectiveBlueZonesSummary(
  overrides?: ZoneOverrides | null,
  baseZones: BlueZoneConfig[] = DEFAULT_BLUE_ZONES,
): EffectiveZoneSummary {
  const effective = applyBlueZoneOverrides(baseZones, overrides);
  return {
    zoneCount: baseZones.filter(z => z.enabled).length,
    baseStreetCount: countUniqueStreets(baseZones),
    addedCount: overrides?.blueAdded.length ?? 0,
    excludedCount: overrides?.blueExcluded.length ?? 0,
    activeStreetCount: countUniqueStreets(effective),
  };
}

export function formatZoneOverridesExport(overrides: ZoneOverrides): string {
  return JSON.stringify(overrides, null, 2);
}

/**
 * Extrae y valida un bloque JSON de zonas incluso si viene pegado desde WhatsApp
 * con texto alrededor o bloques de código markdown.
 */
export function parseZoneOverridesImport(
  rawText: string,
): ZoneOverridesImportResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Pega un JSON de zonas antes de importar.',
      addedRedCount: 0,
      addedBlueCount: 0,
    };
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return {
      ok: false,
      error: 'No se encontró un bloque JSON válido ({ ... }).',
      addedRedCount: 0,
      addedBlueCount: 0,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return {
      ok: false,
      error: 'El texto no tiene formato JSON válido.',
      addedRedCount: 0,
      addedBlueCount: 0,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'El JSON debe ser un objeto con listas de zonas.',
      addedRedCount: 0,
      addedBlueCount: 0,
    };
  }

  const obj = parsed as Record<string, unknown>;
  const hasKnownArray = [
    'redAdded',
    'redExcluded',
    'blueAdded',
    'blueExcluded',
  ].some(key => Array.isArray(obj[key]));

  if (!hasKnownArray) {
    return {
      ok: false,
      error: 'El JSON no contiene listas reconocidas (redAdded / blueAdded).',
      addedRedCount: 0,
      addedBlueCount: 0,
    };
  }

  const sanitized = sanitizeZoneOverrides(obj);
  return {
    ok: true,
    overrides: sanitized,
    addedRedCount: sanitized.redAdded.length,
    addedBlueCount: sanitized.blueAdded.length,
  };
}

export function mergeZoneOverrides(
  current: ZoneOverrides,
  incoming: ZoneOverrides,
): ZoneOverrides {
  return sanitizeZoneOverrides({
    redAdded: [...current.redAdded, ...incoming.redAdded],
    redExcluded: [...current.redExcluded, ...incoming.redExcluded],
    blueAdded: [...current.blueAdded, ...incoming.blueAdded],
    blueExcluded: [...current.blueExcluded, ...incoming.blueExcluded],
  });
}

export class ZoneOverridesStore {
  private readonly storage: KeyValueStorage;
  private readonly baseRedZones: RedZoneConfig[];
  private readonly baseBlueZones: BlueZoneConfig[];

  constructor(
    storage: KeyValueStorage,
    baseRedZones: RedZoneConfig[] = DEFAULT_RED_ZONES,
    baseBlueZones: BlueZoneConfig[] = DEFAULT_BLUE_ZONES,
  ) {
    this.storage = storage;
    this.baseRedZones = baseRedZones;
    this.baseBlueZones = baseBlueZones;
  }

  load(): ZoneOverrides {
    try {
      const raw = this.storage.getString(ZONE_OVERRIDES_STORAGE_KEY);
      if (!raw) {
        return sanitizeZoneOverrides(EMPTY_ZONE_OVERRIDES);
      }
      return sanitizeZoneOverrides(JSON.parse(raw));
    } catch {
      return sanitizeZoneOverrides(EMPTY_ZONE_OVERRIDES);
    }
  }

  save(overrides: ZoneOverrides): ZoneOverrides {
    const clean = sanitizeZoneOverrides(overrides);
    this.storage.set(ZONE_OVERRIDES_STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  importFromJson(
    rawText: string,
    mode: ZoneImportMode = 'MERGE',
  ): ZoneOverridesImportResult {
    const parsed = parseZoneOverridesImport(rawText);
    if (!parsed.ok || !parsed.overrides) {
      return parsed;
    }

    const next =
      mode === 'REPLACE'
        ? this.save(parsed.overrides)
        : this.save(mergeZoneOverrides(this.load(), parsed.overrides));

    return {
      ok: true,
      overrides: next,
      addedRedCount: parsed.addedRedCount,
      addedBlueCount: parsed.addedBlueCount,
    };
  }

  addRedStreet(rawStreet: string): ZoneOverrides {
    const cleaned = cleanStreetLabel(rawStreet);
    const norm = normalizeAddress(cleaned);
    const current = this.load();
    if (!norm) {
      return current;
    }

    const inBase = hasStreetInZones(this.baseRedZones, norm);
    const nextRedExcluded = removeStreetByNorm(current.redExcluded, norm);
    const nextBlueAdded = removeStreetByNorm(current.blueAdded, norm);
    const nextRedAdded = inBase
      ? removeStreetByNorm(current.redAdded, norm)
      : dedupeStreetList([...current.redAdded, cleaned]);

    return this.save({
      ...current,
      redAdded: nextRedAdded,
      redExcluded: nextRedExcluded,
      blueAdded: nextBlueAdded,
    });
  }

  excludeRedStreet(rawStreet: string): ZoneOverrides {
    const cleaned = cleanStreetLabel(rawStreet);
    const norm = normalizeAddress(cleaned);
    const current = this.load();
    if (!norm) {
      return current;
    }

    const wasCustomOnly =
      current.redAdded.some(s => normalizeAddress(s) === norm) &&
      !hasStreetInZones(this.baseRedZones, norm);

    const nextRedAdded = removeStreetByNorm(current.redAdded, norm);
    const nextRedExcluded = wasCustomOnly
      ? current.redExcluded
      : dedupeStreetList([...current.redExcluded, cleaned]);

    return this.save({
      ...current,
      redAdded: nextRedAdded,
      redExcluded: nextRedExcluded,
    });
  }

  restoreRedStreet(rawStreet: string): ZoneOverrides {
    const norm = normalizeAddress(rawStreet);
    const current = this.load();
    if (!norm) {
      return current;
    }
    return this.save({
      ...current,
      redExcluded: removeStreetByNorm(current.redExcluded, norm),
    });
  }

  removeCustomRedStreet(rawStreet: string): ZoneOverrides {
    const norm = normalizeAddress(rawStreet);
    const current = this.load();
    if (!norm) {
      return current;
    }
    return this.save({
      ...current,
      redAdded: removeStreetByNorm(current.redAdded, norm),
    });
  }

  addBlueStreet(rawStreet: string): ZoneOverrides {
    const cleaned = cleanStreetLabel(rawStreet);
    const norm = normalizeAddress(cleaned);
    const current = this.load();
    if (!norm) {
      return current;
    }

    const inBase = hasStreetInZones(this.baseBlueZones, norm);
    const nextBlueExcluded = removeStreetByNorm(current.blueExcluded, norm);
    const nextBlueAdded = inBase
      ? removeStreetByNorm(current.blueAdded, norm)
      : dedupeStreetList([...current.blueAdded, cleaned]);

    return this.save({
      ...current,
      blueAdded: nextBlueAdded,
      blueExcluded: nextBlueExcluded,
    });
  }

  excludeBlueStreet(rawStreet: string): ZoneOverrides {
    const cleaned = cleanStreetLabel(rawStreet);
    const norm = normalizeAddress(cleaned);
    const current = this.load();
    if (!norm) {
      return current;
    }

    const wasCustomOnly =
      current.blueAdded.some(s => normalizeAddress(s) === norm) &&
      !hasStreetInZones(this.baseBlueZones, norm);

    const nextBlueAdded = removeStreetByNorm(current.blueAdded, norm);
    const nextBlueExcluded = wasCustomOnly
      ? current.blueExcluded
      : dedupeStreetList([...current.blueExcluded, cleaned]);

    return this.save({
      ...current,
      blueAdded: nextBlueAdded,
      blueExcluded: nextBlueExcluded,
    });
  }

  restoreBlueStreet(rawStreet: string): ZoneOverrides {
    const norm = normalizeAddress(rawStreet);
    const current = this.load();
    if (!norm) {
      return current;
    }
    return this.save({
      ...current,
      blueExcluded: removeStreetByNorm(current.blueExcluded, norm),
    });
  }

  removeCustomBlueStreet(rawStreet: string): ZoneOverrides {
    const norm = normalizeAddress(rawStreet);
    const current = this.load();
    if (!norm) {
      return current;
    }
    return this.save({
      ...current,
      blueAdded: removeStreetByNorm(current.blueAdded, norm),
    });
  }

  reset(): ZoneOverrides {
    this.storage.delete(ZONE_OVERRIDES_STORAGE_KEY);
    return sanitizeZoneOverrides(EMPTY_ZONE_OVERRIDES);
  }
}
