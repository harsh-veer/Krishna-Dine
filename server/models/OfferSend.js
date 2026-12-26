'use strict';
const mongoose = require('mongoose');

// One row per customer per offer template ("campaign" = template name + language): the last
// result of sending that offer through the WhatsApp Business API. Stops double sending.
const offerSendSchema = new mongoose.Schema(
  {
    campaign: { type: String, required: true }, // e.g. "krishna_merry:en"
    phone: { type: String, required: true }, // 91XXXXXXXXXX
    name: { type: String, default: '' },
    status: { type: String, enum: ['sending', 'sent', 'failed'], default: 'sending' },
    messageId: { type: String, default: '' },
    error: { type: String, default: '' },
    code: { type: Number, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);
offerSendSchema.index({ campaign: 1, phone: 1 }, { unique: true });

module.exports = mongoose.models.OfferSend || mongoose.model('OfferSend', offerSendSchema);
