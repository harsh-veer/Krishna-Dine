'use strict';
const mongoose = require('mongoose');

/**
 * One "Match the dishes" game per order. The card layout (`deck`) lives only here on the server;
 * the customer's phone learns a card only when it is flipped, so a result cannot be forged.
 */
const gameSessionSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    deck: { type: [String], required: true, select: false },
    matched: { type: [Number], default: [] }, // indexes of cards already paired
    open: { type: Number, default: null }, // first card of the current turn
    turns: { type: Number, default: 0 },
    flips: { type: Number, default: 0 }, // also the write guard against double taps
    status: { type: String, enum: ['playing', 'won', 'lost'], default: 'playing' },
    // 'christmas' = Santa's Christmas offer (festive cards, 1-10% gift); 'newyear' = New Year 2027 offer (1-10%); 'classic' = the everyday game (1-5%).
    theme: { type: String, enum: ['classic', 'christmas', 'newyear'], default: 'classic' },
    minDiscount: { type: Number, min: 0, max: 10, default: 0 }, // lowest gift for a win (Christmas offer)
    maxDiscount: { type: Number, min: 1, max: 10, required: true }, // owner's setting when the game started
    discountRate: { type: Number, default: 0, min: 0, max: 10 },
    applied: { type: Boolean, default: false }, // discount written to the order
    startedAt: { type: Date, required: true },
    endedAt: Date,
  },
  { timestamps: true }
);

gameSessionSchema.index({ order: 1 }, { unique: true });

module.exports = mongoose.models.GameSession || mongoose.model('GameSession', gameSessionSchema);
