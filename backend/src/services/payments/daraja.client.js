/**
 * Safaricom Daraja: OAuth, STK push, STK query. Nothing else.
 *
 * What a result MEANS is decided in stk.service.js. Here a push either was
 * accepted (we get a CheckoutRequestID), was clearly refused (no prompt went
 * out), or its outcome is unknown (timeout, no answer): the caller must treat
 * unknown as "maybe sent" and never push again blindly.
 */
const axios = require('axios');
const config = require('../../config/daraja');

class DarajaError extends Error {
  /** @param {'REFUSED'|'UNKNOWN'} kind  REFUSED: no prompt was sent. UNKNOWN: it may have been. */
  constructor(kind, message) {
    super(message);
    this.name = 'DarajaError';
    this.kind = kind;
  }
}

const realTransport = (opts) => axios({ timeout: 30000, validateStatus: () => true, ...opts });
let transport = realTransport;
let token = null; // { value, until }

async function accessToken() {
  if (token && token.until > Date.now()) return token.value;
  const auth = Buffer.from(`${config.consumerKey()}:${config.consumerSecret()}`).toString('base64');
  let res;
  try {
    res = await transport({ method: 'GET', url: `${config.baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, headers: { Authorization: `Basic ${auth}` } });
  } catch (e) {
    throw new DarajaError('REFUSED', `Daraja login did not answer (${e.code || e.message})`); // nothing was pushed yet
  }
  if (res.status !== 200 || !res.data?.access_token) throw new DarajaError('REFUSED', `Daraja login refused (${res.status})`);
  const life = Number(res.data.expires_in) || 3599;
  token = { value: res.data.access_token, until: Date.now() + (life - 60) * 1000 };
  return token.value;
}

/** YYYYMMDDHHmmss in Kenyan time, as Daraja wants it. */
function timestamp(at = new Date()) {
  const k = new Date(at.getTime() + 3 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}${p(k.getUTCMonth() + 1)}${p(k.getUTCDate())}${p(k.getUTCHours())}${p(k.getUTCMinutes())}${p(k.getUTCSeconds())}`;
}

const password = (ts) => Buffer.from(`${config.shortcode()}${config.passkey()}${ts}`).toString('base64');

/**
 * @param {{phone: string, amount: number, reference: string, description: string}} p  phone as 2547XXXXXXXX
 * @returns {Promise<{checkoutRequestId: string, merchantRequestId: string}>}
 */
async function stkPush({ phone, amount, reference, description }) {
  const bearer = await accessToken();
  const ts = timestamp();
  let res;
  try {
    res = await transport({
      method: 'POST',
      url: `${config.baseUrl()}/mpesa/stkpush/v1/processrequest`,
      headers: { Authorization: `Bearer ${bearer}` },
      data: {
        BusinessShortCode: config.shortcode(),
        Password: password(ts),
        Timestamp: ts,
        TransactionType: config.transactionType(),
        Amount: Math.ceil(amount),
        PartyA: phone,
        PartyB: config.partyB(),
        PhoneNumber: phone,
        CallBackURL: config.callbackUrl(),
        AccountReference: String(reference).slice(0, 12),
        TransactionDesc: String(description).slice(0, 13),
      },
    });
  } catch (e) {
    throw new DarajaError('UNKNOWN', `Daraja did not answer the push (${e.code || e.message})`);
  }
  const d = res.data || {};
  if (res.status === 200 && String(d.ResponseCode) === '0' && d.CheckoutRequestID) {
    return { checkoutRequestId: d.CheckoutRequestID, merchantRequestId: d.MerchantRequestID };
  }
  if (res.status >= 500) throw new DarajaError('UNKNOWN', `Daraja error ${res.status}`);
  if (res.status === 401) token = null;
  throw new DarajaError('REFUSED', String(d.errorMessage || d.ResponseDescription || `refused (${res.status})`).slice(0, 200));
}

/**
 * Ask Safaricom what happened to a push. The only answer we act on.
 * @returns {Promise<{state: 'paid'|'failed'|'pending', resultCode?: string, resultDesc?: string}>}
 */
async function stkQuery(checkoutRequestId) {
  let bearer;
  try {
    bearer = await accessToken();
  } catch (_) {
    return { state: 'pending', resultDesc: 'Daraja login failed; will ask again' };
  }
  const ts = timestamp();
  let res;
  try {
    res = await transport({
      method: 'POST',
      url: `${config.baseUrl()}/mpesa/stkpushquery/v1/query`,
      headers: { Authorization: `Bearer ${bearer}` },
      data: { BusinessShortCode: config.shortcode(), Password: password(ts), Timestamp: ts, CheckoutRequestID: checkoutRequestId },
    });
  } catch (_) {
    return { state: 'pending', resultDesc: 'Daraja did not answer; will ask again' };
  }
  const d = res.data || {};
  if (res.status === 200 && d.ResultCode !== undefined) {
    const code = String(d.ResultCode);
    return { state: code === '0' ? 'paid' : 'failed', resultCode: code, resultDesc: String(d.ResultDesc || '').slice(0, 200) };
  }
  if (res.status === 401) token = null;
  // "The transaction is being processed" (500.001.1001) and anything else: not decided yet
  return { state: 'pending', resultDesc: String(d.errorMessage || `status ${res.status}`).slice(0, 200) };
}

module.exports = {
  DarajaError,
  stkPush,
  stkQuery,
  timestamp,
  _setTransport: (fn) => {
    transport = fn || realTransport;
    token = null;
  },
};
