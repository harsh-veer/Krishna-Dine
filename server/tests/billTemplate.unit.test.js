'use strict';
// Switch from restaurant_bill to krishnaa_bill without a database: node --test tests/billTemplate.unit.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

let doc;
const updates = [];
const id = require.resolve(path.join(__dirname, '..', 'models/index.js'));
require.cache[id] = { id, filename: id, loaded: true, exports: { Settings: {
  findOne: (q) => ({ lean: async () => (doc && q['whatsapp.templateName'].$in.includes(doc.whatsapp.templateName) ? doc : null) }),
  updateOne: async (q, u) => { updates.push(u.$set); },
} } };
const { switchBillTemplate } = require('../seed/billTemplate');

test('moves the saved restaurant_bill setup to krishnaa_bill and keeps everything else', async () => {
  doc = { _id: 's1', whatsapp: { templateName: 'restaurant_bill', templateLang: 'en_US', bodyParams: ['name', 'restaurant', 'bill', 'total', 'link'], urlButtons: [{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }, { index: 1, source: 'billToken' }], ownerAlert: { enabled: true, phone: '9876500000' } } };
  assert.equal(await switchBillTemplate(), true);
  const s = updates[0];
  assert.equal(s['whatsapp.templateName'], 'krishnaa_bill');
  assert.equal(s['whatsapp.templateLang'], 'en');
  assert.deepEqual(s['whatsapp.bodyParams'], ['bill', 'amount', 'link']);
  assert.deepEqual(s['whatsapp.urlButtons'], [{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }]);
  assert.ok(!Object.keys(s).some((k) => /ownerAlert|thanks|apology|accessToken|phoneNumberId|autoSend/.test(k)));
});

test('does nothing once the template is krishnaa_bill or anything else the owner picked', async () => {
  updates.length = 0;
  doc = { _id: 's1', whatsapp: { templateName: 'krishnaa_bill' } };
  assert.equal(await switchBillTemplate(), false);
  doc = { _id: 's1', whatsapp: { templateName: 'my_other_bill' } };
  assert.equal(await switchBillTemplate(), false);
  assert.equal(updates.length, 0);
});
