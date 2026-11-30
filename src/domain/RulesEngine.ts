import {
  CompiledPolygonZone,
  GeoPoint,
  QUILICURA_WORK_ZONE,
} from './geo/PolygonEvaluator';
import {
  BlueZoneConfig,
  computeBlueZoneMinRate,
  evaluateBlueZoneRule,
} from './rules/BlueZoneRule';
import {evaluateCashScheduleRule} from './rules/CashScheduleRule';
import {
  evaluateRedZoneRule,
  RedZoneConfig,
  RedZoneReasonCode,
} from './rules/RedZoneRule';
import {evaluateTariffTrafficLight} from './rules/TariffTrafficLightRule';
import {evaluateWorkZoneRule} from './rules/WorkZoneRule';
import {
  AppSettings,
  EvaluationResult,
  ParsedOffer,
  RuleReasonCode,
  TrafficLight,
} from './types';

export interface EvaluationContext {
  now?: Date;
  workZone?: CompiledPolygonZone;
  redZones?: RedZoneConfig[];
  blueZones?: BlueZoneConfig[];
  originPoint?: GeoPoint | null;
  destinationPoint?: GeoPoint | null;
  redZoneReason?: RedZoneReasonCode | null;
}

function formatClp(amount: number): string {
  const rounded = Math.round(amount);
  return `$${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function formatRate(rateClpPerKm: number | null): string {
  return rateClpPerKm !== null ? `${formatClp(rateClpPerKm)}/km` : 'Sin tarifa';
}

function computeAutoRejectDelay(
  light: TrafficLight,
  settings: AppSettings,
): number | null {
  if (!settings.autoRejectEnabled) {
    return null;
  }

  if (light === 'RED') {
    return settings.redAutoRejectSeconds;
  }

  if (
    (light === 'YELLOW' || light === 'BLUE') &&
    settings.enableYellowAutoReject
  ) {
    return settings.redAutoRejectSeconds * settings.yellowTimerMultiplier;
  }

  return null;
}

function buildDisplayCopy(
  light: TrafficLight,
  primaryReason: RuleReasonCode,
  rateClpPerKm: number | null,
  offer: ParsedOffer,
  settings: AppSettings,
  zoneName: string,
  redZoneLabel: string | null,
  blueZoneDetail: {
    label: string;
    scope: string;
    minRequiredRate: number;
  } | null,
): {displayHeadline: string; displaySubline: string} {
  const rateText = formatRate(rateClpPerKm);
  const kmText = offer.totalKm !== null ? `${offer.totalKm} km` : 'km n/d';

  switch (primaryReason) {
    case 'CASH_AFTER_HOURS':
      return {
        displayHeadline: 'RECHAZAR · EFECTIVO',
        displaySubline: `Horario restringido · ${rateText}`,
      };
    case 'RED_ZONE_ORIGIN':
      return {
        displayHeadline: 'RECHAZAR · ZONA ROJA',
        displaySubline: `${redZoneLabel ?? 'Sector restringido'} (Origen) · ${rateText}`,
      };
    case 'RED_ZONE_DESTINATION':
      return {
        displayHeadline: 'RECHAZAR · ZONA ROJA',
        displaySubline: `${redZoneLabel ?? 'Sector restringido'} (Destino) · ${rateText}`,
      };
    case 'RED_ZONE_BOTH':
      return {
        displayHeadline: 'RECHAZAR · ZONA ROJA',
        displaySubline: `${redZoneLabel ?? 'Sector restringido'} (Origen y Destino) · ${rateText}`,
      };
    case 'OUT_OF_WORK_ZONE':
      return {
        displayHeadline: 'RECHAZAR · FUERA DE ZONA',
        displaySubline: `Fuera de ${zoneName} · ${rateText}`,
      };
    case 'LOW_RATE_PER_KM':
      return {
        displayHeadline: `${rateText} · TARIFA BAJA`,
        displaySubline: `Mínimo ${formatClp(settings.minRateClpPerKm)}/km · ${kmText}`,
      };
    case 'BLUE_ZONE_LOW_RATE':
      return {
        displayHeadline: `${rateText} · ZONA AZUL`,
        displaySubline: `${blueZoneDetail?.label ?? 'Zona Azul'} (${blueZoneDetail?.scope ?? 'Sector'}) · Mín ${formatClp(blueZoneDetail?.minRequiredRate ?? settings.minRateClpPerKm)}/km`,
      };
    case 'NEAR_MIN_RATE':
      return {
        displayHeadline: `${rateText} · CERCA DEL MÍNIMO`,
        displaySubline: `Mínimo ${formatClp(settings.minRateClpPerKm)}/km · ${kmText}`,
      };
    case 'PARSE_ERROR':
      return {
        displayHeadline: 'LECTURA INCOMPLETA',
        displaySubline: 'Revisar tarjeta manualmente',
      };
    case 'UNKNOWN_LOCATION':
      return {
        displayHeadline: `${rateText} · REVISAR ZONA`,
        displaySubline: `Comuna no identificada · ${kmText}`,
      };
    case 'OK':
    default:
      if (blueZoneDetail) {
        return {
          displayHeadline: `${rateText} · ACEPTAR`,
          displaySubline: `${blueZoneDetail.label} OK (+${settings.blueZoneSurchargePercent}%) · ${kmText}`,
        };
      }
      return {
        displayHeadline: `${rateText} · ${light === 'GREEN' ? 'ACEPTAR' : 'REVISAR'}`,
        displaySubline: `${zoneName} OK · ${kmText}`,
      };
  }
}

export function evaluateOffer(
  offer: ParsedOffer,
  settings: AppSettings,
  context: EvaluationContext = {},
): EvaluationResult {
  const now = context.now ?? new Date();
  const workZone = context.workZone ?? QUILICURA_WORK_ZONE;

  // P1: Efectivo por horario (CU-05)
  const cashEval = evaluateCashScheduleRule(offer, settings, now);

  // P2: Zonas Rojas (CU-02)
  const redZoneEval = evaluateRedZoneRule(offer, settings, {
    redZones: context.redZones,
    originPoint: context.originPoint,
    destinationPoint: context.destinationPoint,
  });
  const redZoneReason: RedZoneReasonCode | null = settings.redZonesEnabled
    ? context.redZoneReason ?? redZoneEval.reason
    : null;
  const redZoneLabel =
    redZoneEval.destinationMatch?.zoneName ??
    redZoneEval.originMatch?.zoneName ??
    null;

  // P3: Zona de trabajo (CU-01)
  const workZoneEval = evaluateWorkZoneRule(offer, settings, {
    workZone,
    originPoint: context.originPoint,
    destinationPoint: context.destinationPoint,
  });

  // P4: Semáforo tarifario (CU-03) + Zonas Azules (recargo sobre tarifa mínima)
  const tariffEval = evaluateTariffTrafficLight(offer, settings);
  const blueZoneEval = evaluateBlueZoneRule(offer, settings, {
    blueZones: context.blueZones,
    originPoint: context.originPoint,
    destinationPoint: context.destinationPoint,
  });

  const blueMinRate = computeBlueZoneMinRate(
    settings.minRateClpPerKm,
    settings.blueZoneSurchargePercent,
  );
  const blueZoneDetail =
    blueZoneEval.matched && blueZoneEval.zoneName && blueZoneEval.scopeLabel
      ? {
          label: blueZoneEval.zoneName,
          scope: blueZoneEval.scopeLabel,
          minRequiredRate: blueMinRate,
        }
      : null;

  const isBlueZoneBelowSurcharge =
    blueZoneEval.matched &&
    tariffEval.light !== 'RED' &&
    tariffEval.light !== 'UNKNOWN' &&
    tariffEval.rateClpPerKm !== null &&
    tariffEval.rateClpPerKm < blueMinRate;

  const redReasons: RuleReasonCode[] = [];
  const warningReasons: RuleReasonCode[] = [];

  if (cashEval.blocked) {
    redReasons.push(cashEval.reason);
  }
  if (redZoneReason) {
    redReasons.push(redZoneReason);
  }
  if (workZoneEval.status === 'OUTSIDE') {
    redReasons.push('OUT_OF_WORK_ZONE');
  } else if (workZoneEval.status === 'UNKNOWN') {
    warningReasons.push('UNKNOWN_LOCATION');
  }

  if (tariffEval.light === 'RED') {
    redReasons.push(tariffEval.reason);
  } else if (tariffEval.light === 'UNKNOWN') {
    warningReasons.push('PARSE_ERROR');
  } else if (isBlueZoneBelowSurcharge) {
    warningReasons.push('BLUE_ZONE_LOW_RATE');
  } else if (tariffEval.light === 'YELLOW') {
    warningReasons.push('NEAR_MIN_RATE');
  }

  let light: TrafficLight;
  let primaryReason: RuleReasonCode;

  if (redReasons.length > 0) {
    light = 'RED';
    primaryReason = redReasons[0];
  } else if (tariffEval.light === 'UNKNOWN') {
    light = 'UNKNOWN';
    primaryReason = 'PARSE_ERROR';
  } else if (workZoneEval.status === 'UNKNOWN') {
    light = 'UNKNOWN';
    primaryReason = 'UNKNOWN_LOCATION';
  } else if (isBlueZoneBelowSurcharge) {
    light = 'BLUE';
    primaryReason = 'BLUE_ZONE_LOW_RATE';
  } else if (tariffEval.light === 'YELLOW') {
    light = 'YELLOW';
    primaryReason = 'NEAR_MIN_RATE';
  } else {
    light = 'GREEN';
    primaryReason = 'OK';
  }

  const allReasons: RuleReasonCode[] =
    redReasons.length > 0 || warningReasons.length > 0
      ? [...redReasons, ...warningReasons]
      : ['OK'];

  const {displayHeadline, displaySubline} = buildDisplayCopy(
    light,
    primaryReason,
    tariffEval.rateClpPerKm,
    offer,
    settings,
    workZone.name,
    redZoneLabel,
    blueZoneDetail,
  );

  return {
    offerHash: offer.offerHash,
    light,
    rateClpPerKm: tariffEval.rateClpPerKm,
    primaryReason,
    allReasons,
    displayHeadline,
    displaySubline,
    autoRejectDelaySec: computeAutoRejectDelay(light, settings),
  };
}
