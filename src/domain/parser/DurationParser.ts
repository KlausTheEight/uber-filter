export interface ParsedTripDurations {
  pickupMinutes: number | null;
  tripMinutes: number | null;
  totalMinutes: number | null;
}

const RANGE_MIN_RE = /\b\d+\s*[-–—]\s*\d+\s*min/i;
const HOURS_MINS_RE =
  /\b(\d+)\s*(?:h|hr|hrs|hora|horas)\s*(?:(\d+)\s*(?:min|mins|m)\b)?/i;
const MINS_ONLY_RE = /\b(\d+)\s*(?:min|mins|minuto|minutos)\b/i;
const HAS_DIST_PAREN_RE = /\(\s*\d+(?:[.,]\d+)?\s*(?:km|m)\s*\)/i;
const PICKUP_HINT_RE = /recog|a\s+.*?\s+de\s+distancia|para\s+recoger|pickup/i;
const TRIP_HINT_RE = /de\s+viaje|viaje|trip/i;

function normalizeSpaces(raw: string): string {
  return raw.replace(/[\s\u00a0]+/g, ' ').trim();
}

export function extractMinutesFromNode(raw: string): number | null {
  const text = normalizeSpaces(raw);
  if (!text || RANGE_MIN_RE.test(text)) {
    return null;
  }

  const hmMatch = text.match(HOURS_MINS_RE);
  if (hmMatch) {
    const hours = parseInt(hmMatch[1], 10);
    const mins = hmMatch[2] ? parseInt(hmMatch[2], 10) : 0;
    const total = hours * 60 + mins;
    return total >= 1 && total <= 600 ? total : null;
  }

  const minMatch = text.match(MINS_ONLY_RE);
  if (minMatch) {
    const mins = parseInt(minMatch[1], 10);
    return mins >= 1 && mins <= 600 ? mins : null;
  }

  return null;
}

/**
 * Extrae duración de recogida, viaje y total (en minutos) desde los nodos de Uber Driver.
 * Prioriza los tramos con distancia entre paréntesis (ej. "8 min (2.5 km)") e ignora
 * pines de espera del mapa (ej. "1-2 min").
 */
export function parseTripDurations(
  textNodes: readonly string[],
): ParsedTripDurations {
  const distLegs: Array<{minutes: number; norm: string}> = [];
  const fallbackLegs: Array<{minutes: number; norm: string}> = [];

  for (const node of textNodes) {
    const minutes = extractMinutesFromNode(node);
    if (minutes === null) {
      continue;
    }
    const norm = normalizeSpaces(node);
    if (HAS_DIST_PAREN_RE.test(norm)) {
      distLegs.push({minutes, norm});
    } else {
      fallbackLegs.push({minutes, norm});
    }
  }

  const legs = distLegs.length > 0 ? distLegs : fallbackLegs;
  if (legs.length === 0) {
    return {pickupMinutes: null, tripMinutes: null, totalMinutes: null};
  }

  if (legs.length >= 2) {
    const pickupMinutes = legs[0].minutes;
    const tripMinutes = legs[1].minutes;
    return {
      pickupMinutes,
      tripMinutes,
      totalMinutes: pickupMinutes + tripMinutes,
    };
  }

  const single = legs[0];
  if (PICKUP_HINT_RE.test(single.norm) && !TRIP_HINT_RE.test(single.norm)) {
    return {
      pickupMinutes: single.minutes,
      tripMinutes: null,
      totalMinutes: single.minutes,
    };
  }

  return {
    pickupMinutes: null,
    tripMinutes: single.minutes,
    totalMinutes: single.minutes,
  };
}
