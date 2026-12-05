'use strict';
const mongoose = require('mongoose');

// A staff phone running the Krishna Dine Staff Android app. It gets order alarms through
// Firebase Cloud Messaging (FCM), which can wake a locked phone and ring like an alarm clock.
const schema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    role: { type: String, enum: ['admin', 'kitchen', 'waiter'], required: true },
    device: { type: String, default: '' },
    appVersion: { type: String, default: '' },
    lastSuccessAt: { type: Date },
    lastError: { type: String, default: '' },
    failures: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.models.FcmDevice || mongoose.model('FcmDevice', schema);
