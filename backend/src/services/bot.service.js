/**
 * What the WhatsApp assistant (in the ementech backend) may ask DumuWaks.
 * Read-only except for filing a problem. Never returns a phone number,
 * surname, ID photo or exact location, and never logs a phone number.
 * docs/WHATSAPP.md
 */
const User = require('../models/User');
const Booking = require('../models/Booking');
const SupportTicket = require('../models/SupportTicket');
const categories = require('./category.service');
const { siteUrl } = require('../config/whatsapp');
const { groups } = require('../config/towns.json');

const TOWNS = groups.flatMap(([, towns]) => towns.map(([name, lng, lat]) => ({ name, at: [lng, lat] })));
const NEAR_KM = 40; // farther than this is not "in the area"
const PROBLEM_KINDS = ['booking', 'payment', 'complaint', 'technical', 'general', 'other'];

class BotError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const km = ([lng1, lat1], [lng2, lat2]) => Math.hypot((lng1 - lng2) * 111.3 * Math.cos((lat1 * Math.PI) / 180), (lat1 - lat2) * 110.6);
const hasPoint = (loc) => Array.isArray(loc?.coordinates) && loc.coordinates.length === 2 && !(loc.coordinates[0] === 0 && loc.coordinates[1] === 0);
const nearestTown = (at) => TOWNS.reduce((best, t) => (km(at, t.at) < km(at, best.at) ? t : best), TOWNS[0]);
const townByName = (name) => TOWNS.find((t) => t.name.toLowerCase() === String(name || '').trim().toLowerCase());

/** Kenyan numbers in any usual form → 2547XXXXXXXX (or 2541…). Anything else → null. */
function normalisePhone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (/^0[17]\d{8}$/.test(d)) return `254${d.slice(1)}`;
  if (/^[17]\d{8}$/.test(d)) return `254${d}`;
  if (/^254[17]\d{8}$/.test(d)) return d;
  return null;
}

/** A link that opens the booking form with these filled in. Never a price, phone or name. */
function bookingLink({ category, technician, area }) {
  const q = new URLSearchParams();
  if (category) q.set('category', category);
  if (technician) q.set('technician', String(technician));
  if (area) q.set('area', area);
  q.set('src', 'wa');
  return `${siteUrl}/booking-flow?${q.toString()}`;
}

async function technicians({ category, area, lat, lng }) {
  const trades = await categories.active();
  const trade = trades.find((c) => c.slug === String(category || '').trim().toLowerCase());
  if (!trade) throw new BotError(400, 'UNKNOWN_TRADE', 'Unknown trade', { accepted: { category: trades.map((c) => c.slug) } });
  let at;
  let areaName;
  if (lat !== undefined || lng !== undefined) {
    const la = Number(lat);
    const ln = Number(lng);
    if (!(la >= -5 && la <= 5.5 && ln >= 33.5 && ln <= 42.5)) throw new BotError(400, 'UNKNOWN_AREA', 'lat and lng must be inside Kenya', { accepted: { area: TOWNS.map((t) => t.name) } });
    at = [ln, la];
    areaName = nearestTown(at).name;
  } else {
    const town = townByName(area);
    if (!town) throw new BotError(400, 'UNKNOWN_AREA', 'Unknown area', { accepted: { area: TOWNS.map((t) => t.name) } });
    at = town.at;
    areaName = town.name;
  }

  const rows = await User.find({
    role: 'technician',
    status: 'active',
    'kyc.verified': true,
    'skills.category': { $eq: trade.slug },
    'availability.isAvailable': true,
  })
    .select('firstName location rating')
    .limit(500)
    .lean();
  if (rows.length === 0) return { technicians: [], reason: 'none_in_trade', area: areaName, trade: categories.label(trade) };

  const near = rows
    .filter((t) => hasPoint(t.location))
    .map((t) => ({ t, d: km(at, t.location.coordinates) }))
    .filter(({ d }) => d <= NEAR_KM)
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
  if (near.length === 0) return { technicians: [], reason: 'none_in_area', area: areaName, trade: categories.label(trade) };

  return {
    technicians: near.map(({ t, d }) => ({
      id: String(t._id),
      firstName: t.firstName,
      trade: categories.label(trade),
      area: t.location.city || nearestTown(t.location.coordinates).name,
      distanceKm: Math.max(1, Math.round(d)),
      idChecked: true,
      rating: t.rating?.count > 0 ? { average: Math.round(t.rating.average * 10) / 10, count: t.rating.count } : null,
      bookingLink: bookingLink({ category: trade.slug, technician: t._id, area: areaName }),
    })),
    area: areaName,
    trade: categories.label(trade),
  };
}

const PLAIN = {
  pending: ['Waiting for a technician to accept', 'We will message you when someone accepts.'],
  matching: ['Looking for a technician', 'We will message you when someone accepts.'],
  assigned: ['A technician has been asked', 'Wait for them to accept.'],
  accepted: ['Accepted by the technician', 'Open the booking to pay the deposit, so the technician can travel.'],
  en_route: ['The technician is on the way', 'Be ready to let them in.'],
  arrived: ['The technician has arrived', 'Work starts soon.'],
  in_progress: ['Work in progress', 'Check the work when they say it is done.'],
  paused: ['Work paused', 'The technician will continue.'],
  completed: ['Work marked done', 'Check it, then confirm it on the booking, or report a problem.'],
  verified: ['Work confirmed', 'Pay the balance on the booking.'],
  payment_pending: ['Waiting for payment', 'Pay the balance on the booking.'],
  paid: ['Paid and finished', 'Leave a review if you can.'],
  disputed: ['Problem reported', 'Our team is talking to both of you.'],
  refunded: ['Refunded', 'Nothing more to do.'],
  cancelled: ['Cancelled', 'Book again whenever you need.'],
};

async function bookingStatus(bookingNumber, phone) {
  const want = normalisePhone(phone);
  const number = String(bookingNumber || '').trim().toUpperCase();
  const notFound = new BotError(404, 'NOT_FOUND', 'No booking with that number for that phone');
  if (!want || !/^[A-Z0-9-]{4,30}$/.test(number)) throw notFound;
  const b = await Booking.findOne({ bookingNumber: { $eq: number } })
    .select('bookingNumber status scheduledDate serviceCategory customer technician')
    .populate('customer', 'phoneNumber')
    .populate('technician', 'phoneNumber')
    .lean();
  if (!b || ![b.customer?.phoneNumber, b.technician?.phoneNumber].map(normalisePhone).includes(want)) throw notFound;
  const [status, nextStep] = PLAIN[b.status] || ['In progress', 'Open the booking for details.'];
  const trade = (await categories.all()).find((c) => c.slug === b.serviceCategory);
  return {
    bookingNumber: b.bookingNumber,
    status,
    date: b.scheduledDate ? new Date(b.scheduledDate).toISOString().slice(0, 10) : null,
    trade: trade ? categories.label(trade) : b.serviceCategory,
    nextStep,
    link: `${siteUrl}/bookings/${b._id}`,
  };
}

/** A problem from WhatsApp becomes a support ticket: a WhatsApp number does not prove who someone is. */
async function fileProblem({ phone, bookingNumber, description, category, idempotencyKey }) {
  const contactPhone = normalisePhone(phone);
  if (!contactPhone) throw new BotError(400, 'BAD_PHONE', 'phone must be a Kenyan mobile number');
  const existing = await SupportTicket.findOne({ idempotencyKey: { $eq: String(idempotencyKey) } }).select('ticketNumber status').lean();
  if (existing) return { ticket: existing, created: false };

  const local = `0${contactPhone.slice(3)}`;
  const forms = [contactPhone, `+${contactPhone}`, local];
  const person = await User.findOne({ phoneNumber: { $in: forms } }).select('_id').lean();
  let relatedBooking;
  if (bookingNumber) {
    const b = await Booking.findOne({ bookingNumber: { $eq: String(bookingNumber).trim().toUpperCase() } }).select('customer technician').populate('customer technician', 'phoneNumber').lean();
    if (b && [b.customer?.phoneNumber, b.technician?.phoneNumber].map(normalisePhone).includes(contactPhone)) relatedBooking = b._id;
  }
  try {
    const ticket = await SupportTicket.create({
      customer: person?._id,
      customerDetails: person ? undefined : { firstName: 'WhatsApp', lastName: 'caller', phoneNumber: `+${contactPhone}` },
      contactPhone: `+${contactPhone}`,
      subject: `WhatsApp: ${category} problem${relatedBooking ? ` on ${String(bookingNumber).toUpperCase()}` : ''}`,
      description,
      category,
      priority: category === 'complaint' ? 'high' : 'medium',
      source: 'whatsapp',
      relatedBooking,
      idempotencyKey,
    });
    try {
      require('../config/socket').emitToStaff('ticket:new', { id: String(ticket._id), source: 'whatsapp' });
    } catch (_) {
      /* no socket server (scripts, tests) */
    }
    return { ticket, created: true };
  } catch (e) {
    if (e.code !== 11000) throw e;
    const ticket = await SupportTicket.findOne({ idempotencyKey: { $eq: String(idempotencyKey) } }).select('ticketNumber status').lean();
    if (!ticket) throw e;
    return { ticket, created: false };
  }
}

module.exports = { technicians, bookingStatus, fileProblem, normalisePhone, bookingLink, BotError, PROBLEM_KINDS, TOWNS };
