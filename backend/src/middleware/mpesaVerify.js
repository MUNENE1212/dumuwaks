/**
 * M-Pesa Callback Verification Middleware
 *
 * Provides security validation for M-Pesa callback endpoints.
 * Implements:
 * - IP whitelist validation (Safaricom IPs) - MANDATORY in production
 * - HTTPS enforcement check
 * - Callback structure validation
 * - Callback secret verification - REQUIRED in production
 *
 * SECURITY: Production deployments MUST have MPESA_CALLBACK_SECRET configured.
 * The application will fail to start if this is missing in production.
 *
 * @module middleware/mpesaVerify
 */

const logger = require('../utils/logger') || console;

// SECURITY: Startup validation - fail fast if security is not properly configured
const { isDarajaConfigured, isDarajaPartlyConfigured } = require('../config/mpesa');
const crypto = require('crypto');

// Direct M-Pesa (Daraja) is on only with every setting present, the callback
// secret included (config/mpesa.js). While it is off these routes refuse every
// call, so nothing here may stop the server from booting.
const performStartupValidation = () => {
  if (isDarajaConfigured()) {
    if (process.env.NODE_ENV === 'production' && process.env.MPESA_VALIDATE_IPS === 'false') {
      logger.warn('SECURITY WARNING: M-Pesa IP validation is disabled in production. This is not recommended.');
    }
    return;
  }
  if (isDarajaPartlyConfigured()) {
    logger.warn('Direct M-Pesa is partly configured and stays off: its callback routes refuse all calls.');
  }
};
performStartupValidation();

/** While Daraja is off, a call to its callback routes cannot be genuine */
const refuseWhenOff = (res) => res.status(404).json({ ResultCode: 1, ResultDesc: 'Not found' });

/** Constant-time comparison of the shared callback secret */
const secretMatches = (provided, expected) => {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * Safaricom IP ranges for M-Pesa callbacks
 * These IPs should be whitelisted in production
 *
 * Source: https://developer.safaricom.co.ke/docs#ip-whitelisting
 *
 * Note: In sandbox, IP validation may not be applicable.
 * Set MPESA_VALIDATE_IPS=false in development/sandbox environment.
 */
const SAFARICOM_IP_RANGES = [
  // Production IPs (to be updated with actual Safaricom IPs)
  '196.201.214.200',
  '196.201.214.206',
  '196.201.213.114',
  '196.201.214.207',
  '196.201.214.208',
  '196.201.213.44',
  '196.201.213.102',
  '196.201.213.106',
  '196.201.213.108',
  '196.201.213.109',
  // Add more as documented by Safaricom
];

/**
 * Check if an IP is within allowed ranges
 * @param {string} ip - The IP address to check
 * @returns {boolean} - True if IP is allowed
 */
const isAllowedIP = (ip) => {
  if (!ip) return false;

  // Handle localhost and private IPs in development
  if (process.env.NODE_ENV !== 'production') {
    const devAllowedIPs = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
    if (devAllowedIPs.includes(ip)) return true;
  }

  // Check against Safaricom IP ranges
  return SAFARICOM_IP_RANGES.includes(ip);
};

/**
 * Extract client IP from request
 * Handles various proxy configurations
 * @param {object} req - Express request object
 * @returns {string} - Client IP address
 */
const getClientIP = (req) => {
  // trust proxy is 1, so req.ip is the address nginx saw. The first
  // X-Forwarded-For entry is set by the caller and proves nothing.
  return req.ip || req.socket?.remoteAddress || '';
};

/**
 * Validate M-Pesa callback structure
 * Ensures the callback has required fields
 * @param {object} body - Request body
 * @returns {{ valid: boolean, error?: string }}
 */
const validateCallbackStructure = (body) => {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Invalid callback body' };
  }

  // STK Push callback structure
  if (body.Body && body.Body.stkCallback) {
    const callback = body.Body.stkCallback;

    if (typeof callback.MerchantRequestID !== 'string') {
      return { valid: false, error: 'Missing MerchantRequestID' };
    }

    if (typeof callback.CheckoutRequestID !== 'string') {
      return { valid: false, error: 'Missing CheckoutRequestID' };
    }

    if (typeof callback.ResultCode !== 'number') {
      return { valid: false, error: 'Missing ResultCode' };
    }

    return { valid: true };
  }

  // B2C callback structure
  if (body.Result) {
    const result = body.Result;

    if (typeof result.ResultType !== 'number') {
      return { valid: false, error: 'Missing ResultType in B2C callback' };
    }

    if (typeof result.ResultCode !== 'number') {
      return { valid: false, error: 'Missing ResultCode in B2C callback' };
    }

    return { valid: true };
  }

  // C2B validation/confirmation callbacks
  if (body.TransactionType && body.TransID && body.MSISDN) {
    return { valid: true };
  }

  return { valid: false, error: 'Unrecognized callback structure' };
};

/**
 * M-Pesa Callback Verification Middleware
 *
 * Usage:
 * router.post('/callback', mpesaCallbackVerify, mpesaCallback);
 *
 * SECURITY: In production:
 * - IP validation is MANDATORY (cannot be disabled)
 * - Callback secret verification is REQUIRED
 *
 * @param {object} req - Express request object
 * @param {object} res - Express response object
 * @param {function} next - Express next function
 */
const mpesaCallbackVerify = (req, res, next) => {
  if (!isDarajaConfigured()) return refuseWhenOff(res);
  const clientIP = getClientIP(req);
  const isProduction = process.env.NODE_ENV === 'production';

  // SECURITY: IP validation is MANDATORY in production, optional in development
  const validateIPs = isProduction ? true : process.env.MPESA_VALIDATE_IPS !== 'false';

  // Log incoming callback for debugging
  logger.info('M-Pesa callback received', {
    ip: clientIP,
    path: req.path,
    hasBody: !!req.body,
  });

  // 1. HTTPS Enforcement (production only)
  if (isProduction) {
    const isSecure = req.secure ||
                     req.protocol === 'https' ||
                     req.headers['x-forwarded-proto'] === 'https';

    if (!isSecure) {
      logger.error('M-Pesa callback rejected: HTTPS required', {
        ip: clientIP,
        protocol: req.protocol,
      });

      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'HTTPS required for callbacks',
      });
    }
  }

  // 2. IP Whitelist Validation - MANDATORY in production
  if (validateIPs && isProduction) {
    if (!isAllowedIP(clientIP)) {
      logger.error('M-Pesa callback rejected: IP not whitelisted', {
        ip: clientIP,
        allowedIPs: SAFARICOM_IP_RANGES.length,
      });

      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'Access denied',
      });
    }
  }

  // 3. Callback Secret Verification - REQUIRED in production
  const callbackSecret = process.env.MPESA_CALLBACK_SECRET;

  // SECURITY: In production, callback secret is MANDATORY
  if (isProduction && !callbackSecret) {
    logger.error('CRITICAL SECURITY ERROR: MPESA_CALLBACK_SECRET not configured in production');
    return res.status(500).json({
      ResultCode: 1,
      ResultDesc: 'Server configuration error',
    });
  }

  if (callbackSecret) {
    const providedSecret = req.headers['x-mpesa-callback-secret'] ||
                          req.headers['x-callback-secret'];

    if (!secretMatches(providedSecret, callbackSecret)) {
      logger.error('M-Pesa callback rejected: Invalid callback secret', {
        ip: clientIP,
        hasSecret: !!providedSecret,
      });

      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'Invalid credentials',
      });
    }
  }

  // 4. Structure Validation
  const validation = validateCallbackStructure(req.body);
  if (!validation.valid) {
    logger.error('M-Pesa callback rejected: Invalid structure', {
      ip: clientIP,
      error: validation.error,
      body: JSON.stringify(req.body).substring(0, 500),
    });

    return res.status(400).json({
      ResultCode: 1,
      ResultDesc: validation.error,
    });
  }

  // Add verification info to request for logging
  req.mpesaVerification = {
    ip: clientIP,
    ipValidated: validateIPs,
    timestamp: new Date().toISOString(),
  };

  logger.info('M-Pesa callback verified successfully', {
    ip: clientIP,
    merchantRequestId: req.body?.Body?.stkCallback?.MerchantRequestID ||
                       req.body?.Result?.OriginatorConversationID,
  });

  next();
};

/**
 * Optional: Lightweight verification for timeout endpoints
 * Less strict validation for timeout callbacks
 *
 * SECURITY: Callback secret verification is still REQUIRED in production
 */
const mpesaTimeoutVerify = (req, res, next) => {
  if (!isDarajaConfigured()) return refuseWhenOff(res);
  const clientIP = getClientIP(req);
  const isProduction = process.env.NODE_ENV === 'production';

  logger.info('M-Pesa timeout callback received', {
    ip: clientIP,
    path: req.path,
  });

  // SECURITY: Callback secret verification is REQUIRED in production
  const callbackSecret = process.env.MPESA_CALLBACK_SECRET;

  if (isProduction && !callbackSecret) {
    logger.error('CRITICAL SECURITY ERROR: MPESA_CALLBACK_SECRET not configured in production');
    return res.status(500).json({
      ResultCode: 1,
      ResultDesc: 'Server configuration error',
    });
  }

  if (callbackSecret) {
    const providedSecret = req.headers['x-mpesa-callback-secret'];

    if (!secretMatches(providedSecret, callbackSecret)) {
      logger.error('M-Pesa timeout callback rejected: Invalid callback secret', {
        ip: clientIP,
        hasSecret: !!providedSecret,
      });
      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'Invalid credentials',
      });
    }
  }

  next();
};

module.exports = {
  mpesaCallbackVerify,
  mpesaTimeoutVerify,
  isAllowedIP,
  getClientIP,
  validateCallbackStructure,
  SAFARICOM_IP_RANGES,
};
