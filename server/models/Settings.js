'use strict';
const mongoose = require('mongoose');

// Single document holding restaurant-wide configuration (billing rates, invoice header).
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'restaurant', unique: true },
    restaurantName: { type: String, default: 'Krishna Hotel and Restaurant' },
    brandName: { type: String, default: 'Krishna Dine' },
    address: { type: String, default: 'Akbarpur, Ambedkar Nagar, Uttar Pradesh, India' },
    phone: { type: String, default: '' },
    gstin: { type: String, default: '' },
    gstRate: { type: Number, min: 0, max: 28, default: 0 },
    serviceChargeEnabled: { type: Boolean, default: false },
    serviceChargeRate: { type: Number, min: 0, max: 20, default: 0 },
    roundTotal: { type: Boolean, default: true },
    invoiceFooter: { type: String, default: 'Thank you for dining with us!' },
    upiId: { type: String, default: '' },
    // Customer game after ordering: win up to gameMaxDiscount percent off the bill (hard cap 5).
    gameEnabled: { type: Boolean, default: true },
    gameMaxDiscount: { type: Number, min: 1, max: 5, default: 5 },
    // Christmas Eve offer: while on, the game turns into Santa's game and a win gives
    // christmasMinDiscount..christmasMaxDiscount percent off (1-10). Switches itself off at christmasEndsAt.
    christmasEnabled: { type: Boolean, default: false },
    christmasMinDiscount: { type: Number, min: 1, max: 10, default: 1 },
    christmasMaxDiscount: { type: Number, min: 1, max: 10, default: 10 },
    christmasEndsAt: { type: Date, default: null },
    // New Year 2027 offer: same idea with New Year party cards. If both offers are on, this one wins.
    newYearEnabled: { type: Boolean, default: false },
    newYearMinDiscount: { type: Number, min: 1, max: 10, default: 1 },
    newYearMaxDiscount: { type: Number, min: 1, max: 10, default: 10 },
    newYearEndsAt: { type: Date, default: null },
    vapidPublicKey: { type: String, default: '' },
    vapidPrivateKey: { type: String, default: '', select: false },
    // WhatsApp Business Cloud API (owner sets this in Settings; env vars can override the secrets).
    whatsapp: {
      mode: { type: String, enum: ['link', 'cloud'], default: 'link' },
      phoneNumberId: { type: String, trim: true, default: '' },
      wabaId: { type: String, trim: true, default: '' },
      accessToken: { type: String, default: '', select: false }, // encrypted, never sent to the browser
      tokenHint: { type: String, default: '' }, // last 4 characters, to recognise it
      templateName: { type: String, trim: true, default: 'krishnaa_bill' },
      templateLang: { type: String, trim: true, default: 'en' },
      bodyParams: { type: [String], default: undefined },
      paramNames: { type: [String], default: undefined },
      headerParam: { type: String, default: 'none' },
      buttonParam: { type: String, enum: ['none', 'billToken'], default: 'none' }, // old single-button setting
      buttonIndex: { type: Number, min: 0, max: 9, default: 0 },
      // Dynamic URL buttons: which template button (0 = first) and what fills its {{1}}.
      urlButtons: { type: [{ _id: false, index: Number, source: { type: String, enum: ['billToken', 'fixed'] }, fixed: String }], default: undefined },
      autoSend: { type: Boolean, default: false },
      // After a rating: thank-you (above apologyMax stars) or apology (apologyMax stars or fewer).
      thanks: { templateName: String, templateLang: String, bodyParams: { type: [String], default: undefined }, paramNames: { type: [String], default: undefined } },
      apology: { templateName: String, templateLang: String, bodyParams: { type: [String], default: undefined }, paramNames: { type: [String], default: undefined } },
      ratingAuto: { type: Boolean, default: false },
      apologyMax: { type: Number, min: 1, max: 4, default: 3 },
      // Alert to the owner's own number each time a bill / thank-you / sorry goes to a customer.
      ownerAlert: {
        enabled: { type: Boolean, default: false },
        phone: { type: String, default: '' }, // 10-digit Indian mobile
        templateName: { type: String, default: '' }, // empty = plain text (works only within 24 h of the owner messaging the business number)
        templateLang: { type: String, default: 'en' },
        bodyParams: { type: [String], default: undefined },
        paramNames: { type: [String], default: undefined },
        failures: { type: Boolean, default: true }, // also alert when a send fails
        push: { type: Boolean, default: true }, // also a phone notification (KD Staff app / installed web app)
      },
      // Offer (marketing) template sent from the Offers page, e.g. krishna_merry.
      marketing: {
        templateName: { type: String, default: 'krishna_merry' },
        templateLang: { type: String, default: 'en' },
        bodyParams: { type: [String], default: undefined },
        paramNames: { type: [String], default: undefined },
        headerParam: { type: String, default: 'none' },
        buttonValue: { type: String, default: '' }, // {{1}} of the website button; empty = automatic
      },
      updatedAt: Date,
    },
    // Customers (91XXXXXXXXXX) who replied STOP or asked not to get offers. Never sent marketing again.
    marketingOptOut: { type: [String], default: [] },
    // Last owner alerts (newest first), so the owner can see what went out and what failed.
    ownerAlertLog: {
      type: [{ _id: false, at: Date, event: String, kind: String, ok: Boolean, orderId: String, orderNumber: String, customer: String, whatsapp: String, push: String, error: String }],
      default: [],
    },
  },
  { timestamps: true }
);

settingsSchema.statics.get = async function get() {
  return this.findOneAndUpdate({ key: 'restaurant' }, { $setOnInsert: { key: 'restaurant' } }, { upsert: true, new: true });
};

module.exports = mongoose.models.Settings || mongoose.model('Settings', settingsSchema);
