import {EvaluationResult, ParsedOffer, TrafficLight} from './types';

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

const BADGE_LABELS: Record<TrafficLight, string> = {
  GREEN: 'UBERFILTER · VERDE',
  YELLOW: 'UBERFILTER · AMARILLO',
  RED: 'UBERFILTER · ROJO',
  UNKNOWN: 'UBERFILTER · REVISAR',
};

/**
 * Evita disparar el overlay en pantallas sin oferta (ej. mapa libre de Uber o lista de notas).
 */
export function isOfferCandidate(
  offer: Pick<ParsedOffer, 'priceClp' | 'totalKm'>,
): boolean {
  return offer.priceClp !== null || offer.totalKm !== null;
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
    targetPackage: options.targetPackage ?? 'com.ubercab.driver',
  };
}
