const config = require('../../config/whatsapp');

/**
 * WhatsApp campaigns go out on the Emen line (0799), through its own campaign
 * engine (ementech backend, /api/outbound/campaigns, services/productCampaigns.js).
 * The line decides who may get each message at the moment of sending: they
 * opted in or wrote to 0799 within 90 days, no STOP, one outreach in 14 days,
 * 08:00-20:00, spaced 30-90 s, line-wide caps, pause when deliveries stop.
 *
 * Settings: EMEN_LINE_CAMPAIGNS_URL (default: next to the updates URL) and
 * EMEN_LINE_CAMPAIGN_TOKEN, a token with the scope campaigns:send only, which
 * acts for the director so every send is attributed to a person.
 */

class LineError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const url = () =>
  (process.env.EMEN_LINE_CAMPAIGNS_URL || config.line.updatesUrl.replace(/\/updates\/?$/, '/campaigns')).trim().replace(/\/+$/, '');
const token = () => (process.env.EMEN_LINE_CAMPAIGN_TOKEN || '').trim();
const configured = () => /^svc_/.test(token()) && /^https?:\/\//.test(url());

/** Only what the line needs: number, first name, role, an explicit WhatsApp choice. */
const strip = (people) => people.map((p) => ({ phone: p.phone, name: p.name, role: p.role, whatsappOptIn: p.whatsappOptIn === true }));

const realTransport = async (method, href, body) => {
  const res = await fetch(href, {
    method,
    signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { status: res.status, data };
};

let transport = realTransport;

async function call(method, path, body) {
  if (!configured()) throw new LineError('WhatsApp campaigns are not connected yet: the line token (EMEN_LINE_CAMPAIGN_TOKEN) is not set.', 503);
  let r;
  try {
    r = await transport(method, `${url()}${path}`, body);
  } catch (e) {
    throw new LineError(`The 0799 line did not answer (${e.name === 'TimeoutError' ? 'timeout' : 'no connection'}).`);
  }
  if (!r.data || !r.data.success) {
    const msg = r.data && r.data.message ? r.data.message : `the line answered ${r.status}`;
    throw new LineError(`The 0799 line refused: ${msg}`, r.status >= 400 && r.status < 500 ? 400 : 502);
  }
  return r.data.data;
}

const keyFor = (doc) => `outreach-${String(doc._id)}`;

module.exports = {
  LineError,
  configured,
  keyFor,
  preview: (people) => call('POST', '/preview', { brand: 'dumuwaks', people: strip(people) }),
  start: ({ doc, body, people, by }) => call('POST', '/', { brand: 'dumuwaks', key: keyFor(doc), name: doc.title, body, people: strip(people), by }),
  status: (doc) => call('GET', `/dumuwaks/${keyFor(doc)}`),
  pause: (doc) => call('POST', `/dumuwaks/${keyFor(doc)}/pause`),
  _setTransport: (fn) => {
    transport = fn || realTransport;
  },
};
