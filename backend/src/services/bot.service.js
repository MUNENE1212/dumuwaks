/**
 * What the WhatsApp assistant (in the ementech backend) may ask DumuWaks.
 * Read-only except for filing a problem. Never returns a phone number,
 * surname, ID photo or exact location, and never logs a phone number.
 * docs/WHATSAPP.md
 */
const User = require('../models/User');
const Booking = require('../models/Booking');
const SupportTicket = require('../models/SupportTicket');
const WhatsAppRequest = require('../models/WhatsAppRequest');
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

const REQUEST_KINDS = ['booking', 'join', 'human'];
// The Emen line's reference, DW-<INTENT>[-<PAGE>] (ementech lineRefs.js, frontend config/brand.ts).
const REF = /^DW-(BOOK|STATUS|HELP|JOIN|PAY|LOGIN)(-[A-Z0-9]{1,12})?$/;
const PAGE = /^[a-z0-9/-]{1,60}$/;

/**
 * Something asked for on the Emen line (0799) that a person at DumuWaks acts
 * on: a fundi request, a technician who wants to join, or "talk to a person".
 * It lands in DumuWaks' own queue (WhatsApp Desk, socket 'whatsapp:request'),
 * the same place staff turn requests into bookings -- never in Emen's records.
 * One idempotencyKey is one request, however often the line retries.
 */
async function createRequest({ phone, kind, name, trade, area, description, preferredDate, ref, page, idempotencyKey }) {
  const contact = normalisePhone(phone);
  if (!contact) throw new BotError(400, 'BAD_PHONE', 'phone must be a Kenyan mobile number');
  const existing = await WhatsAppRequest.findOne({ idempotencyKey: { $eq: String(idempotencyKey) } }).select('reference status').lean();
  if (existing) return { request: existing, created: false };

  let serviceCategory;
  if (trade) {
    const known = (await categories.all()).find((c) => c.slug === String(trade).trim().toLowerCase());
    if (known) serviceCategory = known.slug; // an unknown trade stays in the description, never invented
  }
  const user = await User.findOne({ phoneNumber: { $in: [contact, `+${contact}`, `0${contact.slice(3)}`] } }).select('_id').lean();
  const fields = {
    kind,
    phone: contact,
    name: name ? String(name).slice(0, 80) : undefined,
    user: user?._id,
    serviceCategory,
    description: [trade && !serviceCategory ? `Trade: ${trade}` : null, description].filter(Boolean).join('. ').slice(0, 1000) || undefined,
    location: area ? { text: String(area).slice(0, 80) } : undefined,
    preferredDate: preferredDate ? String(preferredDate).slice(0, 80) : undefined,
    source: { channel: 'wa-0799', ref: REF.test(ref || '') ? ref : undefined, page: PAGE.test(page || '') ? page : undefined },
    idempotencyKey: String(idempotencyKey),
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const request = await WhatsAppRequest.create({ ...fields, reference: WhatsAppRequest.newReference() });
      try {
        require('../config/socket').emitToStaff('whatsapp:request', {
          _id: request._id, reference: request.reference, kind: request.kind, name: request.name,
          serviceCategory: request.serviceCategory, createdAt: request.createdAt, source: 'wa-0799',
        });
      } catch (_) {
        /* no socket server (scripts, tests) */
      }
      return { request, created: true };
    } catch (e) {
      if (e.code !== 11000) throw e;
      if (e.keyPattern?.idempotencyKey) {
        const again = await WhatsAppRequest.findOne({ idempotencyKey: { $eq: String(idempotencyKey) } }).select('reference status').lean();
        if (again) return { request: again, created: false };
      }
      // a reference collision: try another
    }
  }
  throw new Error('Could not allocate a request reference');
}

/**
 * Is this phone a DumuWaks user? For the Emen line to keep one person as one
 * person (its Lead stores the id). Only the role and whether they are a
 * checked technician: never a name, email or anything else.
 */
async function person(phone) {
  const contact = normalisePhone(phone);
  if (!contact) throw new BotError(400, 'BAD_PHONE', 'phone must be a Kenyan mobile number');
  const u = await User.findOne({ phoneNumber: { $in: [contact, `+${contact}`, `0${contact.slice(3)}`] } })
    .select('_id role kyc.verified').lean();
  if (!u) return { known: false };
  return { known: true, id: String(u._id), role: u.role, idChecked: Boolean(u.kyc?.verified) };
}

module.exports = {
  technicians, bookingStatus, fileProblem, createRequest, person, normalisePhone, bookingLink,
  BotError, PROBLEM_KINDS, REQUEST_KINDS, TOWNS,
};
