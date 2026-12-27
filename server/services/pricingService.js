'use strict';
const { toPaise, toRupees, percentOf } = require('../utils/money');

// Hard ceiling for any bill discount, whatever the settings say. The everyday game stops at 5%;
// only the festive offers (Santa's Christmas gift, the New Year 2027 gift) can go up to 10%.
const MAX_DISCOUNT_RATE = 10;

/**
 * Computes totals from line items. Prices are tax-exclusive.
 * No GST is charged; the gst fields are kept at zero so older orders and reports stay readable.
 * `discountRate` (percent, from the customer game, 0 to 10) comes off the food subtotal before any
 * service charge. With a rate of 0 the result is exactly what it was before discounts existed.
 */
function computeTotals(items, { serviceChargeRate = 0, roundTotal = true, discountRate = 0 } = {}) {
  const gstRate = 0;
  const lines = items.map((i) => {
    const unit = toPaise(i.price);
    return { ...i, lineTotal: toRupees(unit * i.quantity), _line: unit * i.quantity };
  });
  const subtotalP = lines.reduce((sum, l) => sum + l._line, 0);
  const rate = Math.min(Math.max(Number(discountRate) || 0, 0), MAX_DISCOUNT_RATE);
  const discountP = percentOf(subtotalP, rate);
  const afterDiscountP = subtotalP - discountP;
  const serviceP = percentOf(afterDiscountP, serviceChargeRate);
  const taxableP = afterDiscountP + serviceP;
  const cgstP = percentOf(taxableP, gstRate / 2);
  const sgstP = percentOf(taxableP, gstRate / 2);
  const taxP = cgstP + sgstP;
  const rawTotalP = taxableP + taxP;
  const totalP = roundTotal ? Math.round(rawTotalP / 100) * 100 : rawTotalP;

  return {
    items: lines.map(({ _line, ...rest }) => rest),
    subtotal: toRupees(subtotalP),
    discountRate: rate,
    discount: toRupees(discountP),
    serviceChargeRate: Number(serviceChargeRate) || 0,
    serviceCharge: toRupees(serviceP),
    gstRate: Number(gstRate) || 0,
    cgst: toRupees(cgstP),
    sgst: toRupees(sgstP),
    tax: toRupees(taxP),
    roundOff: toRupees(totalP - rawTotalP),
    totalAmount: toRupees(totalP),
  };
}

module.exports = { computeTotals, MAX_DISCOUNT_RATE };
