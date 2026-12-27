/**
 * Guests who reserved a table scan the "Reserved table" QR code and pick their table (1 to 6 only).
 * We remember that for this browser tab, so the order they place is marked "Reserved" for the staff.
 */
export const RESERVED_TABLE_MIN = 1;
export const RESERVED_TABLE_MAX = 6;

const key = (token) => `kd_reserved:${token}`;

export const reservedVisit = {
  mark(token) {
    try {
      sessionStorage.setItem(key(token), '1');
    } catch {
      /* private mode: the order just goes in as a normal one */
    }
  },
  has(token) {
    if (!token) return false;
    try {
      return sessionStorage.getItem(key(token)) === '1';
    } catch {
      return false;
    }
  },
};
