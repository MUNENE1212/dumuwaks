/**
 * The legacy direct M-Pesa integration (Safaricom Daraja: STK push, B2C and
 * their callbacks). Payments run through IntaSend (services/payments/); this
 * path remains only for records made before it.
 *
 * DumuWaks has no Daraja Till/Paybill and no registered callback, so in
 * production it is normally switched off. It is on only when every setting
 * below is present. Off means: the server boots without any MPESA_* variable,
 * STK/B2C calls answer 503, and the Daraja callback routes refuse every call.
 */
const REQUIRED = [
  'MPESA_CONSUMER_KEY',
  'MPESA_CONSUMER_SECRET',
  'MPESA_PASSKEY',
  'MPESA_SHORTCODE',
  'MPESA_CALLBACK_URL',
  'MPESA_CALLBACK_SECRET',
];

const missing = () => REQUIRED.filter((name) => !process.env[name]);

/** Every Daraja setting is present */
const isDarajaConfigured = () => missing().length === 0;

/** Some, but not all, are present: a half-finished setup worth a warning */
const isDarajaPartlyConfigured = () => {
  const gaps = missing().length;
  return gaps > 0 && gaps < REQUIRED.length;
};

class MpesaNotConfiguredError extends Error {
  constructor() {
    super('M-Pesa direct payments are not set up');
    this.name = 'MpesaNotConfiguredError';
    this.code = 'MPESA_NOT_CONFIGURED';
    this.statusCode = 503;
  }
}

module.exports = { REQUIRED, missing, isDarajaConfigured, isDarajaPartlyConfigured, MpesaNotConfiguredError };
