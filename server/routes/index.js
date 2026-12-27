'use strict';
const express = require('express');
const a = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, optionalAuth, authorize, ownerOnly } = require('../middleware/auth');
const { loginLimiter, orderLimiter, publicLimiter, gameLimiter } = require('../middleware/rateLimiters');
const { imageUpload } = require('../middleware/upload');
const v = require('../validators');

const auth = require('../controllers/authController');
const tables = require('../controllers/tableController');
const menu = require('../controllers/menuController');
const orders = require('../controllers/orderController');
const payments = require('../controllers/paymentController');
const reports = require('../controllers/reportController');
const users = require('../controllers/userController');
const settings = require('../controllers/settingsController');
const pub = require('../controllers/publicController');
const uploads = require('../controllers/uploadController');
const push = require('../controllers/pushController');
const offers = require('../controllers/offerController');

const ADMIN = authorize('admin');
const STAFF = authorize('admin', 'kitchen');
// Waiters take and manage orders but never see billing, payments, reports or settings.
const ORDER_STAFF = authorize('admin', 'waiter');
const ALL_STAFF = authorize('admin', 'kitchen', 'waiter');

const router = express.Router();

router.get('/health', (_req, res) => res.json({ success: true, data: { status: 'ok', time: new Date().toISOString() } }));

// ---- Authentication
const authRouter = express.Router();
authRouter.post('/login', loginLimiter, validate({ body: v.auth.login }), a(auth.login));
authRouter.post('/logout', a(auth.logout));
authRouter.get('/me', authenticate, a(auth.me));
authRouter.post('/change-password', authenticate, validate({ body: v.auth.changePassword }), a(auth.changePassword));
router.use('/auth', authRouter);

// ---- Public (customer) endpoints
router.get('/public/tables', publicLimiter, a(pub.listTables));
router.post('/public/select-table', publicLimiter, a(pub.selectTable));
router.get('/public/tables/:token', publicLimiter, a(pub.resolveTable));
router.get('/public/bills/:token', publicLimiter, a(pub.bill));
router.post('/public/bills/:token/feedback', publicLimiter, validate({ body: v.orders.feedback }), a(pub.billFeedback));
router.get('/public/settings', publicLimiter, a(settings.publicSettings));

// ---- Tables (admin)
const tableRouter = express.Router();
tableRouter.use(authenticate);
tableRouter.get('/', ALL_STAFF, a(tables.list));
tableRouter.post('/', ADMIN, validate({ body: v.tables.create }), a(tables.create));
tableRouter.get('/qr/shared', ADMIN, a(tables.sharedQr));
tableRouter.get('/qr/reserved', ADMIN, a(tables.reservedQr));
tableRouter.get('/qr/bulk', ADMIN, validate({ query: v.tables.bulkQuery }), a(tables.bulkQr));
tableRouter.get('/qr/bulk.zip', ADMIN, validate({ query: v.tables.bulkQuery }), a(tables.bulkQr));
tableRouter.put('/:id', ADMIN, validate({ params: v.idParams, body: v.tables.update }), a(tables.update));
tableRouter.delete('/:id', ADMIN, validate({ params: v.idParams }), a(tables.remove));
tableRouter.get('/:id/qr', ADMIN, validate({ params: v.idParams, query: v.tables.qrQuery }), a(tables.qr));
tableRouter.post('/:id/regenerate-qr', ADMIN, validate({ params: v.idParams }), a(tables.regenerateQr));
router.use('/tables', tableRouter);

// ---- Menu & categories (read is public; writes are admin; kitchen may toggle availability)
router.get('/menu', publicLimiter, optionalAuth, validate({ query: v.menu.listQuery }), a(menu.listMenu));
router.get('/push/key', authenticate, ALL_STAFF, a(push.key));
router.post('/push/subscribe', authenticate, ALL_STAFF, a(push.subscribe));
router.post('/push/unsubscribe', authenticate, ALL_STAFF, a(push.unsubscribe));
router.post('/push/status', authenticate, ALL_STAFF, a(push.status));
router.post('/push/test', authenticate, ALL_STAFF, a(push.test));
router.post('/push/renew', publicLimiter, a(push.renew));
router.get('/push/fcm/config', publicLimiter, a(push.fcmConfig));
router.post('/push/fcm/register', authenticate, ALL_STAFF, a(push.fcmRegister));
router.post('/push/fcm/unregister', authenticate, ALL_STAFF, a(push.fcmUnregister));
router.post('/push/fcm/renew', publicLimiter, a(push.fcmRenew));
router.post('/menu', authenticate, ADMIN, validate({ body: v.menu.create }), a(menu.createItem));
router.put('/menu/:id', authenticate, ADMIN, validate({ params: v.idParams, body: v.menu.update }), a(menu.updateItem));
router.patch('/menu/:id/availability', authenticate, STAFF, validate({ params: v.idParams, body: v.menu.availability }), a(menu.setAvailability));
router.delete('/menu/:id', authenticate, ADMIN, validate({ params: v.idParams }), a(menu.deleteItem));

router.get('/categories', publicLimiter, optionalAuth, validate({ query: v.categories.listQuery }), a(menu.listCategories));
router.post('/categories', authenticate, ADMIN, validate({ body: v.categories.create }), a(menu.createCategory));
router.put('/categories/:id', authenticate, ADMIN, validate({ params: v.idParams, body: v.categories.update }), a(menu.updateCategory));
router.delete('/categories/:id', authenticate, ADMIN, validate({ params: v.idParams }), a(menu.deleteCategory));

// ---- Orders
router.post('/orders', orderLimiter, validate({ body: v.orders.create }), a(orders.create));
router.post('/orders/admin', authenticate, ORDER_STAFF, validate({ body: v.orders.adminCreate }), a(orders.createByStaff));
router.get('/orders', authenticate, ALL_STAFF, validate({ query: v.orders.listQuery }), a(orders.list));
router.get('/orders/ratings/today', authenticate, ALL_STAFF, a(orders.ratingsToday));
router.get('/orders/ratings', authenticate, ADMIN, a(orders.ratings));
router.post('/orders/bulk-delete', authenticate, ADMIN, validate({ body: v.orders.bulkDelete }), a(orders.bulkDelete));
router.post('/orders/purge-old', authenticate, ADMIN, validate({ body: v.orders.purge }), a(orders.purgeOld));
router.get('/orders/table/:tableId', authenticate, ALL_STAFF, validate({ params: v.orders.tableParams, query: v.orders.tableQuery }), a(orders.byTable));
router.get('/orders/:id', publicLimiter, optionalAuth, validate({ params: v.idParams, query: v.orders.trackQuery }), a(orders.get));
router.get('/orders/:id/game', gameLimiter, validate({ params: v.idParams }), a(orders.gameInfo));
router.post('/orders/:id/game/start', gameLimiter, validate({ params: v.idParams }), a(orders.gameStart));
router.post('/orders/:id/game/flip', gameLimiter, validate({ params: v.idParams, body: v.orders.gameFlip }), a(orders.gameFlip));
router.post('/orders/:id/feedback', publicLimiter, validate({ params: v.idParams, body: v.orders.feedback }), a(orders.feedback));
router.patch('/orders/:id', authenticate, ORDER_STAFF, validate({ params: v.idParams, body: v.orders.edit }), a(orders.edit));
router.patch('/orders/:id/status', authenticate, ALL_STAFF, validate({ params: v.idParams, body: v.orders.status }), a(orders.updateStatus));

router.delete('/orders/:id', authenticate, ADMIN, validate({ params: v.idParams }), a(orders.remove));

// ---- Billing (admin)
router.get('/orders/:id/bill', authenticate, ADMIN, validate({ params: v.idParams }), a(orders.getBill));
router.post('/orders/:id/bill', authenticate, ADMIN, validate({ params: v.idParams, body: v.orders.bill }), a(orders.generateBill));
router.post('/orders/:id/payments', authenticate, ADMIN, validate({ params: v.idParams, body: v.orders.payment }), a(orders.recordPayment));
router.post('/orders/:id/rating-reply', authenticate, ADMIN, validate({ params: v.idParams, body: v.orders.ratingReply }), a(orders.sendRatingReply));
router.post('/orders/:id/whatsapp', authenticate, ADMIN, validate({ params: v.idParams, body: v.orders.whatsappBill }), a(orders.sendBillWhatsApp));
router.post('/orders/:id/close', authenticate, ADMIN, validate({ params: v.idParams }), a(orders.close));

router.get('/payments', authenticate, ADMIN, a(payments.list));
router.get('/payments/gateway', authenticate, ADMIN, a(payments.gatewayInfo));
router.patch('/payments/:id/confirm', authenticate, ADMIN, validate({ params: v.idParams, body: v.payments.confirm }), a(payments.confirm));
router.patch('/payments/:id/fail', authenticate, ADMIN, validate({ params: v.idParams, body: v.payments.fail }), a(payments.fail));
router.post('/payments/:id/verify', authenticate, ADMIN, validate({ params: v.idParams, body: v.payments.verify }), a(payments.verify));

// ---- Reports (admin)
router.get('/reports/dashboard', authenticate, ADMIN, a(reports.dashboard));
router.get('/reports/daily', authenticate, ADMIN, validate({ query: v.reports.daily }), a(reports.daily));
router.get('/reports/weekly', authenticate, ADMIN, validate({ query: v.reports.weekly }), a(reports.weekly));
router.get('/reports/monthly', authenticate, ADMIN, validate({ query: v.reports.monthly }), a(reports.monthly));

// ---- Staff management (admin)
router.get('/users', authenticate, ADMIN, ownerOnly, a(users.list));
router.post('/users', authenticate, ADMIN, ownerOnly, validate({ body: v.users.create }), a(users.create));
router.put('/users/:id', authenticate, ADMIN, ownerOnly, validate({ params: v.idParams, body: v.users.update }), a(users.update));
router.post('/users/:id/reset-password', authenticate, ADMIN, ownerOnly, validate({ params: v.idParams, body: v.users.resetPassword }), a(users.resetPassword));
router.delete('/users/:id', authenticate, ADMIN, ownerOnly, validate({ params: v.idParams }), a(users.remove));

// ---- Settings (admin)
router.get('/settings', authenticate, ADMIN, a(settings.get));
router.put('/settings', authenticate, ADMIN, validate({ body: v.settings.update }), a(settings.update));
// WhatsApp Cloud API: any admin can see the status; only the owner can change keys or send a test.
const OWNER_WA = (req, _res, next) => (req.user && req.user.email === require('../config/env').env.ownerEmail ? next() : next(require('../utils/ApiError').forbidden('Only the owner can change WhatsApp settings')));
router.get('/settings/whatsapp', authenticate, ADMIN, a(settings.getWhatsApp));
router.put('/settings/whatsapp', authenticate, ADMIN, OWNER_WA, validate({ body: v.settings.whatsapp }), a(settings.updateWhatsApp));
router.post('/settings/whatsapp/check', authenticate, ADMIN, a(settings.checkWhatsApp));
router.post('/settings/whatsapp/test', authenticate, ADMIN, OWNER_WA, validate({ body: v.settings.whatsappTest }), a(settings.testWhatsApp));
router.post('/settings/whatsapp/owner-alert-test', authenticate, ADMIN, OWNER_WA, a(settings.testOwnerAlert));

// ---- Offers through the WhatsApp Business API (owner only)
router.get('/offers/cloud', authenticate, ADMIN, OWNER_WA, a(offers.status));
router.post('/offers/cloud/check', authenticate, ADMIN, OWNER_WA, a(offers.check));
router.post('/offers/cloud/test', authenticate, ADMIN, OWNER_WA, validate({ body: v.offers.test }), a(offers.test));
router.post('/offers/cloud/send', authenticate, ADMIN, OWNER_WA, validate({ body: v.offers.send }), a(offers.send));
router.post('/offers/cloud/opt-out', authenticate, ADMIN, OWNER_WA, validate({ body: v.offers.optOut }), a(offers.optOut));

// ---- Uploads
router.post('/uploads', authenticate, ADMIN, imageUpload.single('image'), a(uploads.create));
router.get('/uploads/:id', validate({ params: v.idParams }), a(uploads.get));

module.exports = router;
