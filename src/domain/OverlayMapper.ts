import {EvaluationResult, ParsedOffer, TrafficLight} from './types';

export interface OverlayDisplayPayload {
  light: TrafficLight;
  badge: string;
  headline: string;
  subline: string;
  meta: string;
  autoHideMs: number;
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
  autoHideMs = 12000,
): OverlayDisplayPayload {
  const priceText = offer.priceClp !== null ? `$${offer.priceClp}` : 'n/d';
  const kmText = offer.totalKm !== null ? `${offer.totalKm} km` : 'n/d';
  const paymentText = offer.isCash ? 'Efectivo' : 'Tarjeta';

  return {
    light: evaluation.light,
    badge: BADGE_LABELS[evaluation.light],
    headline: evaluation.displayHeadline,
    subline: evaluation.displaySubline,
    meta: `${priceText} · ${kmText} · ${paymentText}`,
    autoHideMs,
  };
}
