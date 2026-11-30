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
}

export interface BuildOverlayOptions {
  autoHideMs?: number;
  dryRun?: boolean;
  targetPackage?: string;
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

const BADGE_LABELS: Record<TrafficLight, string> = {
  GREEN: 'UBERFILTER · VERDE',
  YELLOW: 'UBERFILTER · AMARILLO',
  BLUE: 'UBERFILTER · AZUL',
  RED: 'UBERFILTER · ROJO',
  UNKNOWN: 'UBERFILTER · REVISAR',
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

export function buildOverlayPayload(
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
    badge: BADGE_LABELS[evaluation.light],
    headline: evaluation.displayHeadline,
    subline: evaluation.displaySubline,
    meta: `${priceText} · ${kmText} · ${paymentText}`,
    autoHideMs: effectiveAutoHideMs,
    autoRejectDelaySec,
    dryRun: options.dryRun ?? true,
    targetPackage: options.targetPackage ?? UBER_DRIVER_PACKAGE,
  };
}
