/**
 * Daraja STK push (Lipa na M-Pesa Online) on our OWN Till or Paybill: the
 * customer gets the M-Pesa PIN prompt on their phone instead of typing a code.
 * It feeds the same manual payments (deposit and balance) and the same ledger
 * as codes typed by hand. docs/PAYMENTS.md, "Daraja STK push".
 *
 * OFF unless DARAJA_STK_ENABLED=true AND every check below passes. A setting
 * missing or wrong never stops the server: STK stays off, the reason is
 * logged at start and shown to staff, and paying by code keeps working.
 *
 * Not the legacy integration in config/mpesa.js (MPESA_* settings, old
 * records only). The old credentials are treated as leaked: never reuse them.
 */
const REQUIRED = ['DARAJA_CONSUMER_KEY', 'DARAJA_CONSUMER_SECRET', 'DARAJA_PASSKEY', 'DARAJA_SHORTCODE', 'DARAJA_CALLBACK_SECRET'];

const env = () => process.env;
const val = (name) => String(env()[name] || '').trim();

const config = {
  REQUIRED,
  wanted: () => env().DARAJA_STK_ENABLED === 'true',
  mode: () => (val('DARAJA_ENV') === 'production' ? 'production' : 'sandbox'),
  baseUrl: () => (config.mode() === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'),
  consumerKey: () => val('DARAJA_CONSUMER_KEY'),
  consumerSecret: () => val('DARAJA_CONSUMER_SECRET'),
  passkey: () => val('DARAJA_PASSKEY'),
  /** Paybill: the paybill number. Till: the store (head office) number Daraja gave, not the till. */
  shortcode: () => val('DARAJA_SHORTCODE'),
  secret: () => val('DARAJA_CALLBACK_SECRET'),
  /** Where money lands: the number customers see, the same one the manual flow shows. */
  partyB: () => {
    const manual = require('./manualPayments');
    return manual.payType === 'till' ? val('DARAJA_TILL') || manual.payNumber : config.shortcode();
  },
  transactionType: () => (require('./manualPayments').payType === 'till' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline'),
  callbackUrl: () => `${(val('DARAJA_CALLBACK_BASE') || 'https://dumuwaks.co.ke').replace(/\/+$/, '')}/api/v1/payments/daraja/stk/${config.secret()}`,
  /** Prompts per customer per 10 minutes. */
  perCustomer: () => Number(val('DARAJA_STK_PER_10_MIN')) || 5,
};

/** Why STK is off although wanted; null when it can run. Never includes a value. */
config.problem = () => {
  const manual = require('./manualPayments');
  const missing = REQUIRED.filter((n) => !val(n));
  if (missing.length) return `settings missing: ${missing.join(', ')}`;
  if (!manual.enabled) return 'manual M-Pesa is off (MANUAL_MPESA_ENABLED): STK only adds to it';
  if (env().NODE_ENV === 'production' && config.mode() !== 'production') return 'sandbox keys on the live site would record payments that never happened';
  if (config.mode() === 'production' && env().NODE_ENV !== 'production') return 'live keys outside production';
  if (!/^\d{5,7}$/.test(config.shortcode())) return 'DARAJA_SHORTCODE must be 5 to 7 digits';
  if (config.secret().length < 32 || !/^[A-Za-z0-9_-]+$/.test(config.secret())) return 'DARAJA_CALLBACK_SECRET must be 32+ letters, digits, - or _ (openssl rand -hex 24)';
  if (config.partyB() !== manual.payNumber) return `STK would pay ${manual.payType === 'till' ? 'DARAJA_TILL' : 'DARAJA_SHORTCODE'} but customers are shown MPESA_PAY_NUMBER: they must be the same number`;
  if (!/^https:\/\//.test(config.callbackUrl())) return 'DARAJA_CALLBACK_BASE must be https';
  return null;
};

config.on = () => config.wanted() && !config.problem();

/** For the start-up log. */
config.describe = () => {
  if (!config.wanted()) return 'Daraja STK: off (DARAJA_STK_ENABLED is not true)';
  const p = config.problem();
  return p ? `Daraja STK: WANTED BUT OFF: ${p}` : `Daraja STK: on (${config.mode()}, ${config.transactionType()})`;
};

module.exports = config;
