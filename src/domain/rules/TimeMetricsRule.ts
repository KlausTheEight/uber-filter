import {
  AppSettings,
  MetricTone,
  ParsedOffer,
  TripDurationTier,
} from '../types';

export interface TimeMetricsEvaluation {
  totalMinutes: number | null;
  rateClpPerHour: number | null;
  durationTier: TripDurationTier;
  hourlyTone: MetricTone;
  durationTone: MetricTone;
}

/**
 * Calcula ganancia proyectada por hora (CLP/h) y tamaño temporal del viaje (S / M / L).
 * Opera en modo puramente informativo: no modifica el veredicto del semáforo ni gatilla auto-rechazo.
 */
export function evaluateTimeMetrics(
  offer: Pick<ParsedOffer, 'priceClp' | 'totalMinutes'>,
  settings: Pick<
    AppSettings,
    'minRateClpPerHour' | 'shortTripLimitMinutes' | 'mediumTripLimitMinutes'
  >,
): TimeMetricsEvaluation {
  const totalMinutes =
    typeof offer.totalMinutes === 'number' && offer.totalMinutes > 0
      ? offer.totalMinutes
      : null;

  const rateClpPerHour =
    offer.priceClp !== null && totalMinutes !== null
      ? Math.round((offer.priceClp / totalMinutes) * 60)
      : null;

  const shortLimit = settings.shortTripLimitMinutes;
  const mediumLimit = Math.max(shortLimit, settings.mediumTripLimitMinutes);

  let durationTier: TripDurationTier;
  let durationTone: MetricTone;

  if (totalMinutes === null) {
    durationTier = 'UNKNOWN';
    durationTone = 'NEUTRAL';
  } else if (totalMinutes < shortLimit) {
    durationTier = 'S';
    durationTone = 'GREEN';
  } else if (totalMinutes <= mediumLimit) {
    durationTier = 'M';
    durationTone = 'YELLOW';
  } else {
    durationTier = 'L';
    durationTone = 'RED';
  }

  let hourlyTone: MetricTone;
  if (rateClpPerHour === null) {
    hourlyTone = 'NEUTRAL';
  } else if (rateClpPerHour >= settings.minRateClpPerHour) {
    hourlyTone = 'GREEN';
  } else if (rateClpPerHour >= Math.round(settings.minRateClpPerHour * 0.85)) {
    hourlyTone = 'YELLOW';
  } else {
    hourlyTone = 'RED';
  }

  return {
    totalMinutes,
    rateClpPerHour,
    durationTier,
    hourlyTone,
    durationTone,
  };
}
