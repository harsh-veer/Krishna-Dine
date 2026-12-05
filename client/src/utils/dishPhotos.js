// AI-generated photos for the dishes on Krishna Hotel's printed menu card.
//
// The photos live in client/public/dishes/<slug>.webp, one per PRINTED_MENU entry (all 99), named
// after the printed dish name. Live dishes are matched to the card by name (same fuzzy
// match as the menu order), so no database change is needed. A photo the owner uploads
// in Admin > Menu always wins over the AI photo.
import { PRINTED_MENU, printedPosition } from './dishOrder';

export const photoSlug = (s = '') =>
  s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** URL of the AI photo for a dish name, or '' when the dish is not on the printed card. */
export function dishPhoto(name) {
  const pos = printedPosition(name || '');
  if (!Number.isFinite(pos)) return '';
  return `${import.meta.env.BASE_URL || '/'}dishes/${photoSlug(PRINTED_MENU[pos])}.webp`;
}
