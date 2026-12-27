'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isReservedTableNumber } = require('../utils/reservedTables');

test('reserved QR offers tables 1 to 6 only', () => {
  for (const n of ['1', '2', '06', 'T3', 't-4', '5', ' 6 ']) assert.equal(isReservedTableNumber(n), true, n);
  for (const n of ['0', '7', '10', '16', 'Garden-2x', '', null, 'G-12', '1A']) assert.equal(isReservedTableNumber(n), false, String(n));
});
