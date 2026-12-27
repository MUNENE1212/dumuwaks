const express = require('express');
const crypto = require('crypto');
const config = require('../config/daraja');
const stk = require('../services/payments/stk.service');
const logger = require('../utils/logger');

/**
 * Safaricom calls this after an STK prompt. The secret in the path is the
 * only thing that marks it as ours; even so the body is only a trigger: the
 * status query in stk.check decides. Always answers fast, as Daraja expects.
 */
const router = express.Router();

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

router.post('/stk/:secret', express.json({ limit: '20kb' }), async (req, res) => {
  if (!config.on() || !same(req.params.secret, config.secret())) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  try {
    const id = await stk.callback(req.body);
    if (id) await stk.check(id);
  } catch (e) {
    logger.warn(`stk callback: ${e.message} (the poller will ask again)`);
  }
  return undefined;
});

module.exports = router;
