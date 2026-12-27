'use strict';

/** Tables that guests with a reservation can pick from the "Reserved table" QR code. */
const RESERVED_TABLE_MIN = 1;
const RESERVED_TABLE_MAX = 6;

/** True for table numbers 1 to 6, written as "1", "01" or "T1". */
function isReservedTableNumber(tableNumber) {
  const m = String(tableNumber == null ? '' : tableNumber).trim().match(/^[A-Za-z]*[\s_-]?0*(\d+)$/);
  if (!m) return false;
  const n = Number(m[1]);
  return n >= RESERVED_TABLE_MIN && n <= RESERVED_TABLE_MAX;
}

module.exports = { RESERVED_TABLE_MIN, RESERVED_TABLE_MAX, isReservedTableNumber };
