const { getMailState } = require('../services/email.service');

/**
 * GET /health and /api/v1/health. Public: never expose hosts, users,
 * addresses, database or collection names. Each check is one word.
 */
exports.createHealthHandler = (release) => async (req, res) => {
  const { checkDatabaseHealth } = require('../config/db');
  const dbHealth = await checkDatabaseHealth();

  res.status(dbHealth.isHealthy ? 200 : 503).json({
    status: dbHealth.isHealthy ? 'healthy' : 'unhealthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    release,
    database: dbHealth.isHealthy ? 'connected' : 'unavailable',
    // ok | auth_failed | unreachable | unconfigured | unknown | error.
    // Not part of the status code: a mail outage must not fail the deploy gate.
    mail: getMailState(),
  });
};
