import {parseTripDurations} from './DurationParser';
import {ParsedOffer, ScreenBounds} from '../types';
import {normalizeText} from './AddressNormalizer';

export interface ParseOfferOptions {
  includePickupDistance: boolean;
  detectedAtIso?: string;
  rejectButtonBounds?: ScreenBounds;
}

const RATE_PER_KM_REGEX = /\/\s*km\b/i;
const SURGE_OR_PROMO_REGEX =
  /^\s*\+|adicionales|al completar|oportunidades|ganancias|bono|promo|incluido/i;
const CURRENCY_ONLY_REGEX = /^\s*(?:CLP|\$)\s*[\d.,]+\s*$/i;
const PRICE_REGEX =
  /(?:CLP\s*|\$\s*)(\d{1,3}(?:[.,]\d{3})+|\d{3,6})(?!\d)(?!\s*\/\s*km)/i;
const DISTANCE_REGEX = /(\d+(?:[.,]\d+)?)\s*(km|m)\b/i;
const DURATION_REGEX = /\b\d+\+?\s*min\b/i;
const CASH_REGEX = /\b(efectivo|cash)\b/i;

const PICKUP_HINTS = /(distancia|recogida|recoger|pickup|away)/i;
const TRIP_HINTS = /(de viaje|viaje|trip|recorrido)/i;
const ADDRESS_SIGNAL_REGEX =
  /,|\b\d{1,5}\b|\b(av|avda|avenida|calle|pasaje|pje|camino|ruta|autopista|mall|metro|plaza|parque|sta|santa|santo|gral|general|pdte|presidente|cnel|coronel)\b/i;

const UI_NOISE_EXACT = new Set([
  'uberx',
  'uber comfort',
  'comfort',
  'uber flash',
  'flash',
  'uber xl',
  'uber planet',
  'uber moto',
  'uber priority',
  'priority',
  'aceptar',
  'me interesa',
  'rechazar',
  'ignorar',
  'exclusivo',
  'efectivo',
  'pago en efectivo',
  'viaje en efectivo',
  'pago con tarjeta',
  'tarjeta',
  'cash',
  'guest',
  'verificado',
  'usuario verificado',
  'tarifa dinamica',
  'alta demanda',
  'radar de viajes',
  'radar de solicitud de viaje',
  'hoja de ruta',
  'inicio',
  'descubrir',
  'ganancias',
  'buzon',
  'menu',
  'conectarse',
  'desconectarse',
  'no es posible desconectarse',
  'estas conectado',
  'estas desconectado',
  'buscando solicitud de viaje',
  'busca lugares',
  'preferencias',
  'agenda',
  'agenda de solicitud de viaje',
  'sugerencia para ti',
  'mas tarde hoy',
  'funciones de seguridad',
  'reportar un problema con el mapa',
  'tendencias de ganancias',
  'ver tendencias de ganancias',
  'ver proximas promociones',
  'ver tiempo de conduccion',
  'monto minimo de tarifa dinamica',
  'x',
]);

function roundKm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parsePriceClp(textNodes: string[]): number | null {
  for (const raw of textNodes) {
    if (RATE_PER_KM_REGEX.test(raw) || SURGE_OR_PROMO_REGEX.test(raw)) {
      continue;
    }
    const match = raw.match(PRICE_REGEX);
    if (match) {
      const numeric = parseInt(match[1].replace(/[.,]/g, ''), 10);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric;
      }
    }
  }
  return null;
}

function extractDistanceKm(node: string): number | null {
  if (RATE_PER_KM_REGEX.test(node)) {
    return null;
  }
  const match = node.match(DISTANCE_REGEX);
  if (!match) {
    return null;
  }
  const value = parseFloat(match[1].replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  const unit = match[2].toLowerCase();
  return unit === 'm' ? roundKm(value / 1000) : roundKm(value);
}

function parseDistances(textNodes: string[]): {
  pickupKm: number | null;
  tripKm: number | null;
} {
  let pickupKm: number | null = null;
  let tripKm: number | null = null;
  const untagged: number[] = [];

  for (const node of textNodes) {
    const km = extractDistanceKm(node);
    if (km === null) {
      continue;
    }

    if (PICKUP_HINTS.test(node) && pickupKm === null) {
      pickupKm = km;
    } else if (TRIP_HINTS.test(node) && tripKm === null) {
      tripKm = km;
    } else {
      untagged.push(km);
    }
  }

  if (pickupKm === null && tripKm === null) {
    if (untagged.length >= 2) {
      pickupKm = untagged[0];
      tripKm = untagged[1];
    } else if (untagged.length === 1) {
      tripKm = untagged[0];
    }
  } else if (tripKm === null && untagged.length > 0) {
    tripKm = untagged[0];
  } else if (pickupKm === null && untagged.length > 0) {
    pickupKm = untagged[0];
  }

  return {pickupKm, tripKm};
}

function isAddressCandidate(node: string): boolean {
  const trimmed = node.trim();
  if (trimmed.length < 5) {
    return false;
  }
  if (!/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{3,}/.test(trimmed)) {
    return false;
  }
  if (
    RATE_PER_KM_REGEX.test(trimmed) ||
    SURGE_OR_PROMO_REGEX.test(trimmed) ||
    CURRENCY_ONLY_REGEX.test(trimmed) ||
    PRICE_REGEX.test(trimmed) ||
    DISTANCE_REGEX.test(trimmed) ||
    DURATION_REGEX.test(trimmed) ||
    CASH_REGEX.test(trimmed)
  ) {
    return false;
  }

  const normalized = normalizeText(trimmed);
  if (UI_NOISE_EXACT.has(normalized)) {
    return false;
  }

  return true;
}

function extractAddresses(textNodes: string[]): string[] {
  const seen = new Set<string>();
  const uniqueCandidates: string[] = [];

  for (const raw of textNodes) {
    if (!isAddressCandidate(raw)) {
      continue;
    }
    const trimmed = raw.trim();
    const key = normalizeText(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueCandidates.push(trimmed);
    }
  }

  const strongMatches = uniqueCandidates.filter(item =>
    ADDRESS_SIGNAL_REGEX.test(item),
  );

  return strongMatches.length > 0 ? strongMatches : uniqueCandidates;
}

/**
 * Hash FNV-1a 32-bit en JS puro (compatible con Hermes/React Native sin node:crypto).
 */
function computeOfferHash(
  parts: Array<string | number | boolean | null>,
): string {
  const payload = parts.map(p => String(p ?? '')).join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `offer_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function _parseOfferFromTextNodesCore(
  textNodes: string[],
  options: ParseOfferOptions,
): ParsedOffer {
  const priceClp = parsePriceClp(textNodes);
  const {pickupKm, tripKm} = parseDistances(textNodes);

  let totalKm: number | null = null;
  if (options.includePickupDistance) {
    if (pickupKm !== null || tripKm !== null) {
      const sum = roundKm((pickupKm ?? 0) + (tripKm ?? 0));
      totalKm = sum > 0 ? sum : null;
    }
  } else {
    totalKm = tripKm !== null && tripKm > 0 ? tripKm : null;
  }

  const isCash = textNodes.some(node => CASH_REGEX.test(node));

  const addresses = extractAddresses(textNodes);
  let originText: string | null = null;
  let destinationText: string | null = null;

  if (addresses.length >= 2) {
    originText = addresses[0];
    destinationText = addresses[1];
  } else if (addresses.length === 1) {
    destinationText = addresses[0];
  }

  const offerHash = computeOfferHash([
    priceClp,
    totalKm,
    isCash,
    originText ? normalizeText(originText) : null,
    destinationText ? normalizeText(destinationText) : null,
  ]);

  return {
    offerHash,
    detectedAtIso: options.detectedAtIso ?? new Date().toISOString(),
    priceClp,
    pickupKm,
    tripKm,
    totalKm,
    isCash,
    originText,
    destinationText,
    rejectButtonBounds: options.rejectButtonBounds,
  };
}

export function parseOfferFromTextNodes(
  ...args: Parameters<typeof _parseOfferFromTextNodesCore>
): ParsedOffer {
  const base = _parseOfferFromTextNodesCore(...args);
  const durations = parseTripDurations(args[0]);
  return {
    ...base,
    ...durations,
  };
}
