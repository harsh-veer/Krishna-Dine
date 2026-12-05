'use strict';
const mongoose = require('mongoose');

// A staff device (owner, kitchen or waiter) that agreed to receive background order alerts (Web Push).
const schema = new mongoose.Schema(
  {
    endpoint: { type: String, required: true, unique: true },
    keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    role: { type: String, enum: ['admin', 'kitchen', 'waiter'], required: true },
    device: { type: String, default: '' },
    vapidKey: { type: String, default: '' },
    lastSuccessAt: { type: Date },
    lastError: { type: String, default: '' },
    failures: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.models.PushSubscription || mongoose.model('PushSubscription', schema);
