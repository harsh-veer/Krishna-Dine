'use strict';
const { Settings } = require('../models');
const wa = require('../services/whatsappService');

/**
 * One-time switch from the old "restaurant_bill" WhatsApp template to "krishnaa_bill"
 * ("Your bill no. {{1}} is Rs. {{2}}. View or download your bill here: {{3}}" with a
 * "Rooms & Events" website button and a Call button). Only the bill template slots change:
 * token, numbers, owner alert, thank-you / sorry and auto-send stay exactly as saved.
 */
async function switchBillTemplate() {
  const s = await Settings.findOne({ key: 'restaurant', 'whatsapp.templateName': { $in: wa.OLD_TEMPLATES } }).lean();
  if (!s) return false;
  // Keep the owner's choice for the first website button; the Call button never takes a value.
  const first = (wa.normalizeUrlButtons(s.whatsapp || {}) || []).find((b) => b.index === 0);
  const urlButtons = [first && (first.source === 'billToken' || first.fixed) ? first : { index: 0, source: 'fixed', fixed: '?from=whatsapp' }];
  await Settings.updateOne(
    { _id: s._id, 'whatsapp.templateName': { $in: wa.OLD_TEMPLATES } },
    {
      $set: {
        'whatsapp.templateName': wa.DEFAULT_TEMPLATE,
        'whatsapp.templateLang': 'en',
        'whatsapp.bodyParams': [...wa.DEFAULT_BODY_PARAMS],
        'whatsapp.paramNames': [],
        'whatsapp.headerParam': 'none',
        'whatsapp.buttonParam': 'none',
        'whatsapp.urlButtons': urlButtons,
        'whatsapp.updatedAt': new Date(),
      },
    }
  );
  wa.clearTemplateCache();
  console.log(`WhatsApp bill template switched from "${s.whatsapp.templateName}" to "${wa.DEFAULT_TEMPLATE}"`);
  return true;
}

module.exports = { switchBillTemplate };
