/**
 * Every minute: ask Safaricom about STK prompts with no answer yet, and hand
 * prompts whose push never answered to staff. Only when Daraja STK is on, on
 * PM2 instance 0, under a Mongo lock.
 */
const cron = require('node-cron');
const config = require('../config/daraja');
const stk = require('../services/payments/stk.service');
const { withLock } = require('../utils/jobLock');
const logger = require('../utils/logger');

function start() {
  logger.info(config.describe());
  if (!config.on()) return [];
  const instance = process.env.NODE_APP_INSTANCE;
  if (instance !== undefined && instance !== '0') return [];
  return [
    cron.schedule('* * * * *', async () => {
      try {
        await withLock('stk.poll', 55 * 1000, () => stk.poll());
      } catch (e) {
        logger.error(`stk poll failed: ${e.message}`);
      }
    }, { timezone: 'Africa/Nairobi' }),
  ];
}

module.exports = { start };
