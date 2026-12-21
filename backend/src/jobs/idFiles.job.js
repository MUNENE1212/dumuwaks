/** Every night at 03:30: delete ID photos whose time is up. Instance 0 only, under a lock. */
const cron = require('node-cron');
const { purge } = require('../services/kyc/idCheck.service');
const { isOpen } = require('../services/kyc/idFiles');
const { withLock } = require('../utils/jobLock');
const logger = require('../utils/logger');

const run = async () => {
  try {
    const out = await withLock('kyc.purge', 10 * 60 * 1000, () => purge());
    if (out.result) logger.info(`kyc.purge: deleted the photos of ${out.result} ID check(s)`);
  } catch (error) {
    logger.error(`kyc.purge failed: ${error.message}`);
  }
};

function start() {
  const instance = process.env.NODE_APP_INSTANCE;
  if (!isOpen() || (instance !== undefined && instance !== '0')) return null;
  return cron.schedule('30 3 * * *', run, { timezone: 'Africa/Nairobi' });
}

module.exports = { start, run };
