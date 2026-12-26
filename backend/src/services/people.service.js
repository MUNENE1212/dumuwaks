const crypto = require('crypto');
const User = require('../models/User');
const Booking = require('../models/Booking');
const SupportTicket = require('../models/SupportTicket');
const WhatsAppRequest = require('../models/WhatsAppRequest');
const EmailLog = require('../models/EmailLog');
const StaffNote = require('../models/StaffNote');
const AdminAudit = require('../models/AdminAudit');
const { textPattern } = require('../utils/textPattern');
const { isEmailShape, EMAIL_MAX } = require('../utils/emailPattern');
const { PUBLIC_ROLES, isStaff } = require('./staff.service');
const prefs = require('./contactPrefs');

/**
 * The people desk: support and admin look after customers and providers.
 *
 * - Find anyone by name, email or phone; see their account, work, bookings,
 *   tickets, WhatsApp requests, the emails we sent them, and staff notes.
 * - Fix their details, record a note, make an account for someone (a provider
 *   who phoned in, a customer at the counter).
 * - Never staff accounts: those change only on the Staff page (2FA + audit).
 *
 * Every change is one AdminAudit row naming the fields changed (never values:
 * the audit holds no addresses).
 */

class PeopleError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} '.-]{0,59}$/u;
const PHONE_RE = /^\+?\d{7,15}$/;
const PAGE = 25;

const audit = (actor, action, target, detail, ip) =>
  AdminAudit.create({ actor, action, target, detail, ip: String(ip || '').slice(0, 64) }).catch((e) =>
    console.error(`[people] audit not recorded: ${e.name}`)
  );

const digits = (v) => String(v || '').replace(/[\s-]/g, '');

/** "0712 345 678", "+254712345678" and "254712345678" find the same person. */
function phoneVariants(raw) {
  const d = digits(raw).replace(/^\+/, '');
  if (!/^\d{6,15}$/.test(d)) return [];
  const local = d.startsWith('254') ? `0${d.slice(3)}` : d.startsWith('0') ? d : null;
  const intl = local ? `254${local.slice(1)}` : d;
  return [...new Set([d, `+${d}`, local, intl, `+${intl}`].filter(Boolean))];
}

const ROW = 'firstName lastName email phoneNumber role providerTitle status deletedAt isEmailVerified kyc.verified createdAt lastLogin location.city location.county contactChannels signupSource';

const row = (u) => ({
  _id: u._id,
  name: `${u.firstName || ''} ${u.lastName || ''}`.trim(),
  role: u.role,
  providerTitle: u.providerTitle,
  email: u.email,
  phoneNumber: u.phoneNumber,
  status: u.deletedAt ? 'deleted' : u.status,
  emailVerified: Boolean(u.isEmailVerified),
  idChecked: Boolean(u.kyc?.verified),
  area: [u.location?.city, u.location?.county].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ') || null,
  channels: prefs.channelsOf(u),
  source: u.signupSource || null,
  joined: u.createdAt,
  lastLogin: u.lastLogin || null,
});

/** Customers and providers matching q (name, email or phone), newest first. */
async function search({ q, role, status, page = 1 }) {
  const query = { role: { $in: PUBLIC_ROLES } };
  if (typeof role === 'string' && PUBLIC_ROLES.includes(role)) query.role = { $eq: role };
  if (status === 'deleted') query.deletedAt = { $ne: null };
  else if (typeof status === 'string' && ['active', 'suspended', 'banned'].includes(status)) {
    query.status = { $eq: status };
    query.deletedAt = null;
  }
  const text = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  if (text) {
    const or = [];
    const phones = phoneVariants(text);
    if (phones.length) or.push({ phoneNumber: { $in: phones.map(String) } });
    if (text.includes('@')) or.push({ email: { $eq: String(text).toLowerCase() } });
    const words = text.split(/\s+/).filter(Boolean).slice(0, 3);
    const nameMatch = words.map((w) => ({ $or: [{ firstName: { $regex: textPattern(w), $options: 'i' } }, { lastName: { $regex: textPattern(w), $options: 'i' } }, { businessName: { $regex: textPattern(w), $options: 'i' } }] }));
    or.push(nameMatch.length === 1 ? nameMatch[0] : { $and: nameMatch });
    or.push({ email: { $regex: textPattern(text.toLowerCase()), $options: 'i' } });
    query.$or = or;
  }
  const p = Math.min(Math.max(parseInt(page, 10) || 1, 1), 400);
  const [found, total] = await Promise.all([
    User.find(query).select(ROW).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).lean(),
    User.countDocuments(query),
  ]);
  return { rows: found.map(row), total, page: p, pages: Math.ceil(total / PAGE) };
}

async function loadPerson(id) {
  const user = await User.findById(id).lean();
  if (!user) throw new PeopleError(404, 'NO_USER', 'No such person.');
  if (isStaff(user)) throw new PeopleError(403, 'USE_STAFF', 'This is a staff account. Change it on the Staff page.');
  return user;
}

/** Everything staff need to help this person, on one page. */
async function view(id) {
  const u = await loadPerson(id);
  const phones = phoneVariants(u.phoneNumber);
  const [inviter, invited] = await Promise.all([
    u.referredBy ? User.findById(u.referredBy).select('firstName lastName').lean() : null,
    u.role === 'technician' ? User.countDocuments({ referredBy: u._id }) : 0,
  ]);
  const [bookings, tickets, whatsapp, emails, notes, audits] = await Promise.all([
    Booking.find({ $or: [{ customer: u._id }, { technician: u._id }] })
      .select('bookingNumber status serviceCategory customer technician schedule.date pricing.totalAmount createdAt')
      .sort({ createdAt: -1 }).limit(20).lean(),
    SupportTicket.find({ customer: u._id }).select('ticketNumber subject status priority source createdAt').sort({ createdAt: -1 }).limit(20).lean(),
    phones.length
      ? WhatsAppRequest.find({ $or: [{ user: u._id }, { phone: { $in: phones } }] }).select('kind status createdAt ref').sort({ createdAt: -1 }).limit(20).lean()
      : WhatsAppRequest.find({ user: u._id }).select('kind status createdAt ref').sort({ createdAt: -1 }).limit(20).lean(),
    EmailLog.find({ user: u._id }).select('kind subject status createdAt').sort({ createdAt: -1 }).limit(20).lean(),
    StaffNote.find({ user: u._id }).populate('author', 'firstName lastName').sort({ createdAt: -1 }).limit(50).lean(),
    AdminAudit.find({ target: u._id }).populate('actor', 'firstName lastName').select('action result createdAt actor detail').sort({ createdAt: -1 }).limit(20).lean(),
  ]);
  return {
    person: {
      ...row(u),
      firstName: u.firstName,
      lastName: u.lastName,
      businessName: u.businessName || null,
      bio: u.bio || null,
      city: u.location?.city || null,
      county: u.location?.county || null,
      skills: (u.skills || []).map((s) => ({ name: s.name, category: s.category })),
      contactChannels: Object.fromEntries(prefs.CHANNELS.map((c) => [c, prefs.channelOn(u, c)])),
      newsByEmail: u.notificationPreferences?.email?.marketing === true,
      phoneVerified: Boolean(u.isPhoneVerified),
      statusReason: u.statusReason || null,
      invitedBy: inviter ? { _id: inviter._id, name: `${inviter.firstName} ${inviter.lastName}`.trim() } : null,
      invited,
    },
    bookings: bookings.map((b) => ({
      _id: b._id,
      number: b.bookingNumber,
      status: b.status,
      category: b.serviceCategory,
      as: String(b.customer) === String(u._id) ? 'customer' : 'provider',
      date: b.schedule?.date || null,
      amount: b.pricing?.totalAmount ?? null,
      createdAt: b.createdAt,
    })),
    tickets,
    whatsapp,
    emails,
    notes: notes.map((n) => ({ _id: n._id, text: n.text, createdAt: n.createdAt, by: n.author ? `${n.author.firstName} ${n.author.lastName}`.trim() : 'Staff' })),
    history: audits.map((a) => ({ action: a.action, result: a.result, createdAt: a.createdAt, by: a.actor ? `${a.actor.firstName} ${a.actor.lastName}`.trim() : 'System', fields: a.detail?.fields })),
  };
}

const str = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v);

/**
 * Change a person's details. Returns the fields changed. A new email is
 * unproven until they confirm it: we send them the link.
 */
async function update(id, body, { actor, ip, actorRole }) {
  const u = await loadPerson(id);
  const set = {};
  const unset = {};
  const changed = [];
  const fail = (message) => {
    throw new PeopleError(400, 'BAD_FIELD', message);
  };

  for (const f of ['firstName', 'lastName']) {
    if (body[f] === undefined) continue;
    const v = str(body[f]);
    if (typeof v !== 'string' || !NAME_RE.test(v)) fail(`Enter a real ${f === 'firstName' ? 'first' : 'last'} name`);
    if (v === u[f]) continue;
    // The ID-checked badge vouches for this name
    if (u.kyc?.verified && actorRole !== 'admin') throw new PeopleError(409, 'NAME_CHECKED', 'We checked this name against their ID. Ask an admin to change it.');
    set[f] = v;
    changed.push(f);
  }

  if (body.email !== undefined) {
    const v = str(body.email);
    if (typeof v !== 'string' || v.length > EMAIL_MAX || !isEmailShape(v)) fail('Enter a valid email address');
    const email = v.toLowerCase();
    if (email !== u.email) {
      if (await User.exists({ email, _id: { $ne: u._id } })) throw new PeopleError(409, 'EMAIL_TAKEN', 'Another account already uses this email.');
      set.email = email;
      set.isEmailVerified = false;
      changed.push('email');
    }
  }

  if (body.phoneNumber !== undefined) {
    const v = digits(body.phoneNumber);
    if (!PHONE_RE.test(v)) fail('Enter a valid phone number');
    if (v !== u.phoneNumber) {
      set.phoneNumber = v;
      set.isPhoneVerified = false;
      changed.push('phoneNumber');
    }
  }

  for (const [f, max] of [['businessName', 80], ['bio', 1000]]) {
    if (body[f] === undefined) continue;
    const v = body[f] === null ? '' : str(body[f]);
    if (typeof v !== 'string' || v.length > max) fail(`${f === 'bio' ? 'About' : 'Business name'} is too long`);
    if (v === (u[f] || '')) continue;
    if (v) set[f] = v;
    else unset[f] = 1;
    changed.push(f);
  }

  for (const f of ['city', 'county']) {
    if (body[f] === undefined) continue;
    const v = body[f] === null ? '' : str(body[f]);
    if (typeof v !== 'string' || v.length > 60) fail('Keep the place under 60 characters');
    if (v === (u.location?.[f] || '')) continue;
    set[`location.${f}`] = v;
    changed.push(f);
  }

  if (body.providerTitle !== undefined) {
    if (u.role !== 'technician') fail('Only providers have a title');
    let t;
    try {
      t = prefs.readTitle(body.providerTitle);
    } catch (e) {
      fail(e.message);
    }
    if ((t || '') !== (u.providerTitle || '')) {
      if (t) set.providerTitle = t;
      else unset.providerTitle = 1;
      changed.push('providerTitle');
    }
  }

  if (body.contactChannels !== undefined) {
    let ch;
    try {
      ch = prefs.readChannels(body.contactChannels, u.contactChannels);
    } catch (e) {
      fail(e.message);
    }
    if (prefs.CHANNELS.some((c) => ch[c] !== prefs.channelOn(u, c))) {
      Object.assign(set, prefs.channelsUpdate(ch, 'staff'));
      changed.push('contactChannels');
    }
  }

  if (!changed.length) return { changed };
  await User.updateOne({ _id: u._id }, { ...(Object.keys(set).length && { $set: set }), ...(Object.keys(unset).length && { $unset: unset }) });
  await audit(actor, 'people.update', u._id, { fields: changed }, ip);

  if (changed.includes('email')) {
    const fresh = await User.findById(u._id);
    try {
      await require('../controllers/auth.controller').sendFreshVerification(fresh, actor);
    } catch (e) {
      console.error(`[people] verification to the new address not sent: ${e.mailState || e.name}`);
      return { changed, verificationSent: false };
    }
    return { changed, verificationSent: true };
  }
  return { changed };
}

/** Make an account for someone who asked for one by phone, WhatsApp or in person. */
async function create(body, { actor, ip }) {
  const role = body.role === 'technician' ? 'technician' : body.role === 'customer' ? 'customer' : null;
  if (!role) throw new PeopleError(400, 'BAD_FIELD', 'Choose customer or provider');
  const firstName = str(body.firstName);
  const lastName = str(body.lastName);
  if (typeof firstName !== 'string' || !NAME_RE.test(firstName) || typeof lastName !== 'string' || !NAME_RE.test(lastName)) {
    throw new PeopleError(400, 'BAD_FIELD', 'Enter their first and last name');
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > EMAIL_MAX || !isEmailShape(email)) throw new PeopleError(400, 'BAD_FIELD', 'Enter a valid email address: the link to choose a password goes there');
  const phoneNumber = digits(body.phoneNumber);
  if (!PHONE_RE.test(phoneNumber)) throw new PeopleError(400, 'BAD_FIELD', 'Enter a valid phone number');

  let channels;
  let title;
  try {
    channels = body.contactChannels === undefined ? undefined : prefs.readChannels(body.contactChannels);
    title = role === 'technician' && body.providerTitle !== undefined ? prefs.readTitle(body.providerTitle) : undefined;
  } catch (e) {
    throw new PeopleError(400, 'BAD_FIELD', e.message);
  }

  const taken = await User.findOne({ $or: [{ email }, { phoneNumber: { $in: phoneVariants(phoneNumber) } }] }).select('_id role').lean();
  if (taken) {
    const e = new PeopleError(409, 'ALREADY_REGISTERED', 'Someone already has an account with this email or phone number.');
    if (!isStaff(taken)) e.existing = taken._id; // staff can open it instead
    throw e;
  }

  const city = typeof body.city === 'string' ? body.city.trim().slice(0, 60) : '';
  const county = typeof body.county === 'string' ? body.county.trim().slice(0, 60) : '';
  const user = new User({
    firstName,
    lastName,
    email,
    phoneNumber,
    // Nobody knows this: they choose their own from the emailed link
    password: `${crypto.randomBytes(24).toString('base64url')}aA1!`,
    role,
    status: 'active',
    isEmailVerified: false,
    signupSource: 'staff',
    ...(title ? { providerTitle: title } : {}),
    ...(channels ? { contactChannels: { ...channels, updatedAt: new Date(), updatedVia: 'staff' } } : {}),
    ...(city || county ? { location: { type: 'Point', coordinates: [0, 0], city, county } } : {}),
  });
  const token = user.generatePasswordResetToken();
  user.passwordResetExpires = Date.now() + 3 * 24 * 60 * 60 * 1000; // they may not open it today
  await user.save();
  await audit(actor, 'people.create', user._id, { role }, ip);

  let emailed = true;
  try {
    await require('./email.service').sendAccountMadeEmail(user, token, actor);
  } catch (e) {
    emailed = false;
    console.error(`[people] account email not sent: ${e.mailState || e.name}`);
  }
  return { _id: user._id, emailed };
}

async function addNote(id, text, { actor, ip }) {
  const u = await loadPerson(id);
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean || clean.length > 2000) throw new PeopleError(400, 'BAD_FIELD', 'Write a note of up to 2000 characters');
  const note = await StaffNote.create({ user: u._id, author: actor, text: clean });
  await audit(actor, 'people.note', u._id, undefined, ip);
  return { _id: note._id, createdAt: note.createdAt };
}

module.exports = { search, view, update, create, addNote, PeopleError, phoneVariants };
