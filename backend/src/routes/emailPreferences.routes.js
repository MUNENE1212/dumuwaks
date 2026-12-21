const express = require('express');
const { createRateLimiter } = require('../middleware/rateLimiter');
const ctrl = require('../controllers/emailPreferences.controller');

const router = express.Router();

// Per IP. Generous: mail providers send one-click unsubscribes from shared addresses.
const limiter = createRateLimiter({ canBeDisabled: false, windowMs: 15 * 60 * 1000, max: 100 });

/**
 * @swagger
 * /api/v1/email/preferences/{token}:
 *   get:
 *     summary: Page with the person's email choice. Changes nothing.
 *     tags: [Email]
 *     security: []
 *     parameters: [{ in: path, name: token, required: true, schema: { type: string } }]
 *     responses: { 200: { description: HTML page }, 404: { description: The link is not valid } }
 *   post:
 *     summary: Opt in or out of news by email. With no `choice` it opts out (one-click, RFC 8058).
 *     tags: [Email]
 *     security: []
 *     parameters: [{ in: path, name: token, required: true, schema: { type: string } }]
 *     requestBody:
 *       content:
 *         application/x-www-form-urlencoded:
 *           schema: { type: object, properties: { choice: { type: string, enum: [in, out] } } }
 *     responses: { 200: { description: HTML page }, 404: { description: The link is not valid } }
 */
router.get('/preferences/:token', limiter, ctrl.show);
router.post('/preferences/:token', limiter, ctrl.save);

module.exports = router;
