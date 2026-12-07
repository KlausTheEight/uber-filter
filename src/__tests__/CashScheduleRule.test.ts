import {evaluateCashScheduleRule} from '../domain/rules/CashScheduleRule';

describe('CashScheduleRule (Efectivo ON/OFF)', () => {
  it('bloquea ofertas en efectivo cuando cashFilterEnabled está encendido', () => {
    const res = evaluateCashScheduleRule({isCash: true}, {cashFilterEnabled: true});
    expect(res.blocked).toBe(true);
    expect(res.reason).toBe('CASH_AFTER_HOURS');
  });

  it('permite ofertas en efectivo cuando cashFilterEnabled está apagado', () => {
    const res = evaluateCashScheduleRule({isCash: true}, {cashFilterEnabled: false});
    expect(res.blocked).toBe(false);
    expect(res.reason).toBe('OK');
  });

  it('siempre permite ofertas con tarjeta aunque el filtro esté encendido', () => {
    const res = evaluateCashScheduleRule({isCash: false}, {cashFilterEnabled: true});
    expect(res.blocked).toBe(false);
    expect(res.reason).toBe('OK');
  });
});
