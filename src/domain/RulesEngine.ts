import {
  applyBlueZoneOverrides,
  applyRedZoneOverrides,
  ZoneOverrides,
} from '../data/zoneOverridesStore';
import {DEFAULT_RED_ZONES} from './rules/RedZoneRule';
import {DEFAULT_BLUE_ZONES} from './rules/BlueZoneRule';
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
import {evaluateTimeMetrics} from './rules/TimeMetricsRule';
import {evaluateWorkZoneRule} from './rules/WorkZoneRule';
import {
  AppSettings,
  EvaluationResult,
  MetricTone,
  ParsedOffer,
  RuleReasonCode,
  TrafficLight,
} from './types';

export interface EvaluationContext {
  now?: Date;
  workZone?: CompiledPolygonZone;
  redZones?: RedZoneConfig[];
  zoneOverrides?: ZoneOverrides;
  useDefaultBaseZones?: boolean;
  blueZones?: BlueZoneConfig[];
  originPoint?: GeoPoint | null;
  destinationPoint?: GeoPoint | null;
  redZoneReason?: RedZoneReasonCode | null;
}

const REASON_LABELS: Record<RuleReasonCode, string> = {
  OK: 'Cumple todas las reglas',
  CASH_AFTER_HOURS: 'Efectivo bloqueado',
  RED_ZONE_ORIGIN: 'Origen en Zona Roja',
  RED_ZONE_DESTINATION: 'Destino en Zona Roja',
  RED_ZONE_BOTH: 'Origen y destino en Zona Roja',
  OUT_OF_WORK_ZONE: 'Fuera de Quilicura',
  LOW_RATE_PER_KM: 'Tarifa baja',
  BLUE_ZONE_LOW_RATE: 'Tarifa insuficiente para Zona Azul',
  NEAR_MIN_RATE: 'Cerca del mínimo',
  UNKNOWN_LOCATION: 'Comuna no identificada',
  PARSE_ERROR: 'Lectura incompleta',
};

export function formatRuleReason(reason: RuleReasonCode): string {
  return REASON_LABELS[reason] ?? reason;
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
    return settings.yellowAutoRejectSeconds;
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
        displaySubline: `Pago en efectivo bloqueado · ${rateText}`,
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
        displaySubline: `${settings.workZoneEnabled ? zoneName : 'Tarifa'} OK · ${kmText}`,
      };
  }
}

function _evaluateOfferCore(
  offer: ParsedOffer,
  settings: AppSettings,
  context: EvaluationContext = {},
): EvaluationResult {
  const now = context.now ?? new Date();
  const workZone = context.workZone ?? QUILICURA_WORK_ZONE;

  // P1: Pago en efectivo (ON/OFF)
  const cashEval = evaluateCashScheduleRule(offer, settings, now);

  // P2: Zonas Rojas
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

  // P3: Zona de trabajo
  const workZoneEval = evaluateWorkZoneRule(offer, settings, {
    workZone,
    originPoint: context.originPoint,
    destinationPoint: context.destinationPoint,
  });

  // P4: Tarifa + Zonas Azules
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

  const isBlueZoneBelowBase =
    blueZoneEval.matched &&
    tariffEval.rateClpPerKm !== null &&
    tariffEval.rateClpPerKm < settings.minRateClpPerKm;

  const isBlueZoneBelowSurcharge =
    blueZoneEval.matched &&
    tariffEval.rateClpPerKm !== null &&
    tariffEval.rateClpPerKm >= settings.minRateClpPerKm &&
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

  if (tariffEval.light === 'RED' || isBlueZoneBelowBase) {
    redReasons.push('LOW_RATE_PER_KM');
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

  const timeMetrics = evaluateTimeMetrics(offer, settings);
  const muteMetricTones = light === 'RED';
  const rawTariffTone: MetricTone =
    tariffEval.rateClpPerKm === null
      ? 'NEUTRAL'
      : tariffEval.light === 'RED' || isBlueZoneBelowBase
        ? 'RED'
        : isBlueZoneBelowSurcharge
          ? 'BLUE'
          : tariffEval.light === 'YELLOW'
            ? 'YELLOW'
            : 'GREEN';

  const tariffTone: MetricTone = muteMetricTones ? 'NEUTRAL' : rawTariffTone;
  const hourlyTone: MetricTone = muteMetricTones
    ? 'NEUTRAL'
    : timeMetrics.hourlyTone;
  const durationTone: MetricTone = muteMetricTones
    ? 'NEUTRAL'
    : timeMetrics.durationTone;

  return {
    offerHash: offer.offerHash,
    light,
    rateClpPerKm: tariffEval.rateClpPerKm,
    rateClpPerHour: timeMetrics.rateClpPerHour,
    totalMinutes: timeMetrics.totalMinutes,
    durationTier: timeMetrics.durationTier,
    tariffTone,
    hourlyTone,
    durationTone,
    primaryReason,
    allReasons,
    displayHeadline,
    displaySubline,
    autoRejectDelaySec: computeAutoRejectDelay(light, settings),
  };
}

export function evaluateOffer(
  offer: Parameters<typeof _evaluateOfferCore>[0],
  settings: Parameters<typeof _evaluateOfferCore>[1],
  context?: Parameters<typeof _evaluateOfferCore>[2],
): ReturnType<typeof _evaluateOfferCore> {
  const ctx = context ?? {};
  const useBase = ctx.useDefaultBaseZones !== false;
  if (!ctx.zoneOverrides && useBase) {
    return _evaluateOfferCore(offer, settings, ctx);
  }
  const baseRed = useBase ? DEFAULT_RED_ZONES : [];
  const baseBlue = useBase ? DEFAULT_BLUE_ZONES : [];
  return _evaluateOfferCore(offer, settings, {
    ...ctx,
    redZones:
      ctx.redZones ??
      (ctx.zoneOverrides
        ? applyRedZoneOverrides(baseRed, ctx.zoneOverrides)
        : baseRed),
    blueZones:
      ctx.blueZones ??
      (ctx.zoneOverrides
        ? applyBlueZoneOverrides(baseBlue, ctx.zoneOverrides)
        : baseBlue),
  });
}
