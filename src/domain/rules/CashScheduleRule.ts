import {AppSettings, ParsedOffer} from '../types';

export interface CashRuleEvaluation {
  blocked: boolean;
  reason: 'CASH_AFTER_HOURS' | 'OK';
}

/**
 * Filtro binario de pago en efectivo: si está encendido, bloquea cualquier oferta en efectivo.
 */
export function evaluateCashScheduleRule(
  offer: Pick<ParsedOffer, 'isCash'>,
  settings: Pick<AppSettings, 'cashFilterEnabled'>,
  _now?: Date,
): CashRuleEvaluation {
  if (!settings.cashFilterEnabled || !offer.isCash) {
    return {blocked: false, reason: 'OK'};
  }

  return {blocked: true, reason: 'CASH_AFTER_HOURS'};
}
