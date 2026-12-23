import {getActiveEditionConfig} from '../config/editionConfig';
import {EvaluationResult, ParsedOffer, ScreenBounds, TrafficLight} from './types';

export interface OverlayDisplayPayload {
  offerHash: string;
  light: TrafficLight;
  badge: string;
  headline: string;
  subline: string;
  meta: string;
  autoHideMs: number;
  autoRejectDelaySec: number;
  dryRun: boolean;
  targetPackage: string;
  tariffValue?: string;
  tariffTone?: string;
  hourlyValue?: string;
  hourlyTone?: string;
  durationValue?: string;
  durationSub?: string;
  durationTone?: string;
}

export interface BuildOverlayOptions {
  autoHideMs?: number;
  dryRun?: boolean;
  targetPackage?: string;
  badgePrefix?: string;
}

export interface OfferCandidateContext {
  packageName?: string;
  textNodes?: string[];
  rejectButtonBounds?: ScreenBounds | null;
}

const UBER_DRIVER_PACKAGE = 'com.ubercab.driver';

const OFFER_ANCHOR_EXACT = new Set([
  'aceptar',
  'me interesa',
  'accept',
  'match',
]);

const OFFER_ANCHOR_REGEX =
  /\/\s*km\s*est\.?|radar de solicitud de viaje/i;

const LIGHT_BADGE_SUFFIX: Record<TrafficLight, string> = {
  GREEN: 'VERDE',
  YELLOW: 'AMARILLO',
  BLUE: 'AZUL',
  RED: 'ROJO',
  UNKNOWN: 'REVISAR',
};

function hasUberOfferAnchor(
  textNodes: string[] | undefined,
  rejectButtonBounds: ScreenBounds | null | undefined,
): boolean {
  if (rejectButtonBounds != null) {
    return true;
  }
  if (!textNodes || textNodes.length === 0) {
    return false;
  }
  return textNodes.some(raw => {
    const trimmed = raw.trim();
    return (
      OFFER_ANCHOR_EXACT.has(trimmed.toLowerCase()) ||
      OFFER_ANCHOR_REGEX.test(trimmed)
    );
  });
}

/**
 * Evita disparar el overlay en pantallas de navegación de Uber (Inicio, Ganancias, Mapa)
 * o notas sin estructura de viaje en Keep.
 */
export function isOfferCandidate(
  offer: Pick<ParsedOffer, 'priceClp' | 'totalKm'>,
  context: OfferCandidateContext = {},
): boolean {
  if (context.packageName === UBER_DRIVER_PACKAGE) {
    const hasAnchor = hasUberOfferAnchor(
      context.textNodes,
      context.rejectButtonBounds,
    );
    return hasAnchor && (offer.priceClp !== null || offer.totalKm !== null);
  }

  // En notas de prueba (Google Keep) o sin paquete, exige precio Y distancia
  return offer.priceClp !== null && offer.totalKm !== null;
}

function _buildOverlayPayloadCore(
  offer: ParsedOffer,
  evaluation: EvaluationResult,
  options: BuildOverlayOptions = {},
): OverlayDisplayPayload {
  const priceText = offer.priceClp !== null ? `$${offer.priceClp}` : 'n/d';
  const kmText = offer.totalKm !== null ? `${offer.totalKm} km` : 'n/d';
  const paymentText = offer.isCash ? 'Efectivo' : 'Tarjeta';

  const autoRejectDelaySec = evaluation.autoRejectDelaySec ?? 0;
  const baseAutoHideMs = options.autoHideMs ?? 12000;
  const effectiveAutoHideMs =
    autoRejectDelaySec > 0
      ? Math.max(baseAutoHideMs, (autoRejectDelaySec + 5) * 1000)
      : baseAutoHideMs;

  return {
    offerHash: offer.offerHash,
    light: evaluation.light,
    badge: `${options.badgePrefix ?? getActiveEditionConfig().badgePrefix} · ${LIGHT_BADGE_SUFFIX[evaluation.light]}`,
    headline: evaluation.displayHeadline,
    subline: evaluation.displaySubline,
    meta: `${priceText} · ${kmText} · ${paymentText}`,
    autoHideMs: effectiveAutoHideMs,
    autoRejectDelaySec,
    dryRun: options.dryRun ?? true,
    targetPackage: options.targetPackage ?? UBER_DRIVER_PACKAGE,
  };
}

function formatHudClp(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return '--';
  }
  const rounded = Math.round(value);
  return `$${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function buildOverlayPayload(
  ...args: Parameters<typeof _buildOverlayPayloadCore>
): OverlayDisplayPayload {
  const base = _buildOverlayPayloadCore(...args);
  const [offer, evaluation] = args;

  const tariffValue =
    evaluation.rateClpPerKm !== null
      ? `${formatHudClp(evaluation.rateClpPerKm)}/km`
      : '--/km';

  const hourlyValue =
    evaluation.rateClpPerHour !== null &&
    evaluation.rateClpPerHour !== undefined
      ? `${formatHudClp(evaluation.rateClpPerHour)}/h`
      : '--/h';

  const mins = evaluation.totalMinutes;
  const tier = evaluation.durationTier ?? 'UNKNOWN';
  const durationValue =
    mins === null || mins === undefined
      ? '-- min'
      : tier !== 'UNKNOWN'
        ? `${tier} · ${mins}m`
        : `${mins} min`;

  const durationSub =
    offer.pickupMinutes != null && offer.tripMinutes != null
      ? `Rec ${offer.pickupMinutes} + ${offer.tripMinutes}m`
      : tier === 'S'
        ? 'Viaje corto'
        : tier === 'M'
          ? 'Viaje mediano'
          : tier === 'L'
            ? 'Viaje largo'
            : 'Duración';

  return {
    ...base,
    tariffValue,
    tariffTone: evaluation.tariffTone ?? 'NEUTRAL',
    hourlyValue,
    hourlyTone: evaluation.hourlyTone ?? 'NEUTRAL',
    durationValue,
    durationSub,
    durationTone: evaluation.durationTone ?? 'NEUTRAL',
  };
}
