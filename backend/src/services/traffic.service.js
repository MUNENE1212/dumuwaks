const crypto = require('crypto');
const { TrafficCount, TrafficVisitor } = require('../models/Traffic');
const { kenyaTime } = require('./email/campaigns');

/**
 * Counts what the site's pages report (POST /api/v1/public/hit) and builds
 * the admin's traffic view. Daily counts only; see models/Traffic.js.
 */

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http|java\/|facebookexternalhit|whatsapp/i;
const WA_REF = /^DW-(BOOK|STATUS|HELP|JOIN|PAY|LOGIN)(-[A-Z0-9]{1,12})?$/;
const OWN = /(^|\.)dumuwaks\.co\.ke$/;
const MAX_DAYS = 90;

/** /services/64b1f0c2a9e4d3b2c1a0f9e8?x=1 -> /services/:id. Null if it does not look like one of our paths. */
function cleanPath(raw) {
  let path = String(raw || '').split(/[?#]/)[0].toLowerCase();
  if (!path.startsWith('/') || path.length > 200) return null;
  path = path
    .split('/')
    .map((seg) => (/^[0-9a-f]{24}$/.test(seg) || /^\d{3,}$/.test(seg) || /^[0-9a-f-]{32,36}$/.test(seg) || seg.length > 40 ? ':id' : seg))
    .slice(0, 4)
    .join('/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return /^\/[a-z0-9\-/:_.]*$/.test(path) ? path || '/' : null;
}

/** Where a visit came from: the utm_source, else the referring site, else "direct". */
function cleanSource(ref, utm) {
  const u = String(utm || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40);
  if (u) return u;
  if (!ref) return 'direct';
  try {
    const host = new URL(ref).hostname.toLowerCase().replace(/^www\./, '');
    if (OWN.test(host)) return null; // moving between our own pages
    if (/(^|\.)google\./.test(host)) return 'google';
    if (/(^|\.)(facebook|fb)\.com$|^l\.facebook\.com$|^m\.facebook\.com$/.test(host)) return 'facebook';
    if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
    if (/(^|\.)(t\.co|twitter\.com|x\.com)$/.test(host)) return 'x';
    if (/(^|\.)(wa\.me|whatsapp\.com)$/.test(host)) return 'whatsapp';
    if (/(^|\.)bing\.com$/.test(host)) return 'bing';
    return /^[a-z0-9.-]{1,60}$/.test(host) ? host : 'other';
  } catch {
    return 'other';
  }
}

function device(ua) {
  if (/ipad|tablet|kindle|playbook|silk/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone|ipod|opera mini|iemobile/i.test(ua)) return 'mobile';
  return 'desktop';
}

const daySecret = (day) => crypto.createHmac('sha256', process.env.JWT_SECRET || 'dev').update(`traffic:${day}`).digest();
const visitorId = (day, ip, ua) => crypto.createHmac('sha256', daySecret(day)).update(`${ip}|${ua}`).digest('base64url');

let indexed = null;
/** Production does not build indexes at boot; without them counts would split and hashes never expire. */
const ensureIndexes = () => (indexed ||= Promise.all([TrafficCount.createIndexes(), TrafficVisitor.createIndexes()]).catch((e) => {
  indexed = null;
  throw e;
}));

const bump = (day, kind, key) => TrafficCount.updateOne({ day, kind, key }, { $inc: { n: 1 } }, { upsert: true });

/**
 * One report from a page. kind "page" when a page is shown, "wa" when a
 * WhatsApp link is tapped. Returns what was counted, or why not.
 */
async function record({ kind, path, ref, utm, waRef, ip, ua, now = Date.now() }) {
  ua = String(ua || '').slice(0, 300);
  if (!ua || BOT.test(ua)) return { counted: false, reason: 'bot' };
  const day = kenyaTime(now).ymd;
  await ensureIndexes();

  if (kind === 'wa') {
    if (!WA_REF.test(String(waRef || ''))) return { counted: false, reason: 'bad_ref' };
    await Promise.all([bump(day, 'wa', waRef), bump(day, 'total', 'wa')]);
    return { counted: true };
  }

  const p = cleanPath(path);
  if (!p) return { counted: false, reason: 'bad_path' };
  const jobs = [bump(day, 'total', 'views'), bump(day, 'page', p)];
  const source = cleanSource(ref, utm);
  try {
    await TrafficVisitor.create({ _id: `${day}:${visitorId(day, ip, ua)}` });
    // First page of this visitor today: that is a visit, so count where it came from and the device.
    jobs.push(bump(day, 'total', 'visitors'), bump(day, 'device', device(ua)), bump(day, 'source', source || 'direct'));
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
  await Promise.all(jobs);
  return { counted: true };
}

function daysBack(n, now = Date.now()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(kenyaTime(now - i * 24 * 60 * 60 * 1000).ymd);
  return out;
}

/** Everything the admin's traffic screen shows, for the last `days` days. */
async function report({ days = 30, now = Date.now() } = {}) {
  days = Math.min(Math.max(parseInt(days, 10) || 30, 1), MAX_DAYS);
  const list = daysBack(days, now);
  const from = list[0];
  const rows = await TrafficCount.find({ day: { $gte: from } }).lean();

  const series = Object.fromEntries(list.map((d) => [d, { day: d, views: 0, visitors: 0, wa: 0, signups: 0, technicians: 0, bookings: 0, requests: 0 }]));
  const tops = { page: {}, source: {}, device: {}, wa: {} };
  for (const r of rows) {
    if (!series[r.day]) continue;
    if (r.kind === 'total') series[r.day][r.key] = r.n;
    else tops[r.kind][r.key] = (tops[r.kind][r.key] || 0) + r.n;
  }

  // What the visits turned into, from the records themselves.
  const since = new Date(`${from}T00:00:00+03:00`);
  const byDay = (Model, match, extra = {}) =>
    Model.aggregate([
      { $match: { createdAt: { $gte: since }, ...match } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+03:00' } }, n: { $sum: 1 }, ...extra } },
    ]);
  const User = require('../models/User');
  const Booking = require('../models/Booking');
  const WhatsAppRequest = require('../models/WhatsAppRequest');
  const [users, bookings, requests] = await Promise.all([
    byDay(User, { role: { $in: ['customer', 'technician', 'corporate'] }, deletedAt: null }, { tech: { $sum: { $cond: [{ $eq: ['$role', 'technician'] }, 1, 0] } } }),
    byDay(Booking, {}),
    byDay(WhatsAppRequest, {}),
  ]);
  for (const r of users) if (series[r._id]) Object.assign(series[r._id], { signups: r.n, technicians: r.tech });
  for (const r of bookings) if (series[r._id]) series[r._id].bookings = r.n;
  for (const r of requests) if (series[r._id]) series[r._id].requests = r.n;

  const days_ = Object.values(series);
  const sum = (k) => days_.reduce((a, d) => a + (d[k] || 0), 0);
  const top = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, count }));
  return {
    days,
    from,
    to: list[list.length - 1],
    totals: { views: sum('views'), visitors: sum('visitors'), wa: sum('wa'), signups: sum('signups'), technicians: sum('technicians'), bookings: sum('bookings'), requests: sum('requests') },
    series: days_,
    pages: top(tops.page, 15),
    sources: top(tops.source),
    devices: top(tops.device),
    whatsapp: top(tops.wa),
    countingSince: (await TrafficCount.findOne({}).sort({ day: 1 }).select('day').lean())?.day || null,
  };
}

module.exports = { record, report, cleanPath, cleanSource, device, WA_REF, BOT };
