import { api, unwrap } from './api';

export const authApi = {
  login: (body) => unwrap(api.post('/auth/login', body, { skipAuth: true })),
  logout: () => unwrap(api.post('/auth/logout')),
  me: () => unwrap(api.get('/auth/me')),
  changePassword: (body) => unwrap(api.post('/auth/change-password', body)),
};

export const publicApi = {
  table: (token) => unwrap(api.get(`/public/tables/${encodeURIComponent(token)}`, { skipAuth: true })),
  tables: (reserved = false) => unwrap(api.get('/public/tables', { params: reserved ? { reserved: 1 } : {}, skipAuth: true })),
  selectTable: (tableId, reserved = false) => unwrap(api.post('/public/select-table', reserved ? { tableId, reserved: true } : { tableId }, { skipAuth: true })),
  settings: () => unwrap(api.get('/public/settings', { skipAuth: true })),
  bill: (token) => unwrap(api.get(`/public/bills/${encodeURIComponent(token)}`, { skipAuth: true })),
  billFeedback: (token, body) => unwrap(api.post(`/public/bills/${encodeURIComponent(token)}/feedback`, body, { skipAuth: true })),
  menu: () => unwrap(api.get('/menu', { skipAuth: true })),
  placeOrder: (body) => unwrap(api.post('/orders', body, { skipAuth: true })),
  feedback: (id, token, body) => unwrap(api.post(`/orders/${id}/feedback`, body, { headers: { 'X-Order-Token': token }, skipAuth: true })),
  order: (id, token) => unwrap(api.get(`/orders/${id}`, { headers: { 'X-Order-Token': token }, skipAuth: true })),
  game: (id, token) => unwrap(api.get(`/orders/${id}/game`, { headers: { 'X-Order-Token': token }, skipAuth: true })),
  gameStart: (id, token) => unwrap(api.post(`/orders/${id}/game/start`, {}, { headers: { 'X-Order-Token': token }, skipAuth: true })),
  gameFlip: (id, token, index) => unwrap(api.post(`/orders/${id}/game/flip`, { index }, { headers: { 'X-Order-Token': token }, skipAuth: true })),
};

export const menuApi = {
  list: (params) => unwrap(api.get('/menu', { params: { all: true, ...params } })),
  create: (body) => unwrap(api.post('/menu', body)),
  update: (id, body) => unwrap(api.put(`/menu/${id}`, body)),
  setAvailability: (id, isAvailable) => unwrap(api.patch(`/menu/${id}/availability`, { isAvailable })),
  remove: (id) => unwrap(api.delete(`/menu/${id}`)),
  categories: () => unwrap(api.get('/categories', { params: { all: true } })),
  createCategory: (body) => unwrap(api.post('/categories', body)),
  updateCategory: (id, body) => unwrap(api.put(`/categories/${id}`, body)),
  removeCategory: (id) => unwrap(api.delete(`/categories/${id}`)),
  upload: (file) => {
    const fd = new FormData();
    fd.append('image', file);
    return unwrap(api.post('/uploads', fd));
  },
};

export const tableApi = {
  list: () => unwrap(api.get('/tables')),
  create: (body) => unwrap(api.post('/tables', body)),
  update: (id, body) => unwrap(api.put(`/tables/${id}`, body)),
  remove: (id) => unwrap(api.delete(`/tables/${id}`)),
  qr: (id) => unwrap(api.get(`/tables/${id}/qr`)),
  sharedQr: () => unwrap(api.get('/tables/qr/shared')),
  reservedQr: () => unwrap(api.get('/tables/qr/reserved')),
  regenerate: (id) => unwrap(api.post(`/tables/${id}/regenerate-qr`)),
  bulkQr: (ids) => unwrap(api.get('/tables/qr/bulk', { params: ids?.length ? { ids: ids.join(',') } : {} })),
};

export const orderApi = {
  list: (params) => api.get('/orders', { params }).then((r) => r.data),
  get: (id) => unwrap(api.get(`/orders/${id}`)),
  ratingsToday: () => unwrap(api.get('/orders/ratings/today')),
  ratingReply: (id, body) => unwrap(api.post(`/orders/${id}/rating-reply`, body || {})),
  ratings: (days) => unwrap(api.get('/orders/ratings', { params: { days } })),
  byTable: (tableId, params) => unwrap(api.get(`/orders/table/${tableId}`, { params })),
  setStatus: (id, status, reason) => unwrap(api.patch(`/orders/${id}/status`, { status, reason })),
  bill: (id) => unwrap(api.get(`/orders/${id}/bill`)),
  generateBill: (id, body = {}) => unwrap(api.post(`/orders/${id}/bill`, body)),
  pay: (id, body) => unwrap(api.post(`/orders/${id}/payments`, body)),
  close: (id) => unwrap(api.post(`/orders/${id}/close`)),
  sendWhatsApp: (id, phone) => unwrap(api.post(`/orders/${id}/whatsapp`, phone ? { phone } : {})),
  remove: (id) => unwrap(api.delete(`/orders/${id}`)),
  createByAdmin: (body) => unwrap(api.post('/orders/admin', body)),
  edit: (id, body) => unwrap(api.patch(`/orders/${id}`, body)),
  bulkDelete: (ids) => unwrap(api.post('/orders/bulk-delete', { ids })),
  purgeOld: (olderThanDays, dryRun = false) => unwrap(api.post('/orders/purge-old', { olderThanDays, dryRun })),
};

export const paymentApi = {
  confirm: (id, body) => unwrap(api.patch(`/payments/${id}/confirm`, body)),
  fail: (id, body = {}) => unwrap(api.patch(`/payments/${id}/fail`, body)),
  gateway: () => unwrap(api.get('/payments/gateway')),
};

export const reportApi = {
  dashboard: () => unwrap(api.get('/reports/dashboard')),
  daily: (date) => unwrap(api.get('/reports/daily', { params: { date } })),
  weekly: (end) => unwrap(api.get('/reports/weekly', { params: { end } })),
  monthly: (month) => unwrap(api.get('/reports/monthly', { params: { month } })),
};

export const userApi = {
  list: () => unwrap(api.get('/users')),
  create: (body) => unwrap(api.post('/users', body)),
  update: (id, body) => unwrap(api.put(`/users/${id}`, body)),
  resetPassword: (id, password) => unwrap(api.post(`/users/${id}/reset-password`, { password })),
  remove: (id) => unwrap(api.delete(`/users/${id}`)),
};

export const settingsApi = {
  get: () => unwrap(api.get('/settings')),
  update: (body) => unwrap(api.put('/settings', body)),
  whatsapp: () => unwrap(api.get('/settings/whatsapp')),
  updateWhatsapp: (body) => unwrap(api.put('/settings/whatsapp', body)),
  checkWhatsapp: () => unwrap(api.post('/settings/whatsapp/check', {})),
  testWhatsapp: (phone) => unwrap(api.post('/settings/whatsapp/test', { phone })),
  testOwnerAlert: () => unwrap(api.post('/settings/whatsapp/owner-alert-test', {})),
};

// Offers through the WhatsApp Business API (owner only).
export const offerApi = {
  cloud: () => unwrap(api.get('/offers/cloud')),
  check: () => unwrap(api.post('/offers/cloud/check', {})),
  test: (phone) => unwrap(api.post('/offers/cloud/test', { phone })),
  send: (customers, resend = false) => unwrap(api.post('/offers/cloud/send', { customers, resend }, { timeout: 120000 })),
  optOut: (phone, optedOut) => unwrap(api.post('/offers/cloud/opt-out', { phone, optedOut })),
};

export const pushApi = {
  key: () => unwrap(api.get('/push/key')),
  subscribe: (sub) => unwrap(api.post('/push/subscribe', sub)),
  unsubscribe: (endpoint) => unwrap(api.post('/push/unsubscribe', { endpoint })),
  test: (endpoint, fcmToken) => unwrap(api.post('/push/test', { endpoint, fcmToken })),
  status: (endpoint, fcmToken) => unwrap(api.post('/push/status', { endpoint, fcmToken })),
  // Krishna Dine Staff Android app (alarm through Firebase Cloud Messaging)
  fcmConfig: () => unwrap(api.get('/push/fcm/config')),
  fcmRegister: (body) => unwrap(api.post('/push/fcm/register', body)),
  fcmUnregister: (token) => unwrap(api.post('/push/fcm/unregister', { token })),
};
