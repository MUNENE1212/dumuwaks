const crypto = require('crypto');
const User = require('../models/User');
const AdminAudit = require('../models/AdminAudit');

/**
 * Staff accounts, managed by admins from the site.
 *
 * Nobody ever sees or types someone else's password: every path that needs a
 * new one sets a random password and emails the person a link.
 *
 * An admin cannot change their own role, status or 2FA here. That also means
 * the platform can never lose its last admin: the person acting is always
 * still an active admin when they finish. (Handing over your own account is
 * allowed: it stays an admin account.)
 */

const STAFF_ROLES = ['admin', 'support'];
const PUBLIC_ROLES = ['customer', 'technician', 'corporate'];
const isStaff = (user) => !PUBLIC_ROLES.includes(user?.role); // includes 'employee', a role the schema no longer has

class StaffError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Raw reads: accounts with a retired role or no status must still be listed and fixable.
const FIELDS = { firstName: 1, lastName: 1, email: 1, phoneNumber: 1, role: 1, status: 1, twoFactorEnabled: 1, isEmailVerified: 1, lastLogin: 1, loginHistory: { $slice: -1 }, createdAt: 1, passwordResetExpires: 1 };

const view = (u, now) => ({
  _id: u._id,
  firstName: u.firstName,
  lastName: u.lastName,
  email: u.email,
  phoneNumber: u.phoneNumber,
  role: u.role,
  roleKnown: STAFF_ROLES.includes(u.role),
  status: u.status || 'not set',
  twoFactorEnabled: Boolean(u.twoFactorEnabled),
  lastLogin: u.lastLogin || u.loginHistory?.[0]?.timestamp || null,
  // They were sent a link and have not used it
  linkPending: Boolean(u.passwordResetExpires && new Date(u.passwordResetExpires).getTime() > now),
  createdAt: u.createdAt,
});

async function list(now = Date.now()) {
  const rows = await User.collection.find({ role: { $nin: PUBLIC_ROLES } }, { projection: FIELDS }).sort({ createdAt: 1 }).toArray();
  return rows.map((u) => view(u, now));
}

const randomPassword = () => crypto.randomBytes(48).toString('base64');
const endSessions = (userId) => {
  try {
    require('../config/socket').disconnectUser(userId);
  } catch (_) {
    /* no socket server (scripts, tests) */
  }
};

/** Set an unknown password, refuse every open session, and mint a one-hour link. */
async function lockWithLink(user, extra = {}) {
  user.set({ ...extra, password: randomPassword(), passwordChangedAt: new Date(), refreshTokens: [] });
  const token = user.generatePasswordResetToken();
  await user.save({ validateModifiedOnly: true });
  endSessions(user._id);
  return token;
}

async function mail(user, token, kind, by) {
  try {
    await require('./email.service').sendStaffLinkEmail(user, token, kind, by);
    return true;
  } catch (_) {
    return false; // already logged by the email service; the caller says so
  }
}

const cleanPhone = (v) => String(v || '').replace(/[\s-]/g, '');

async function assertFree({ email, phoneNumber }, exceptId) {
  const or = [email && { email }, phoneNumber && { phoneNumber }].filter(Boolean);
  if (or.length && (await User.exists({ $or: or, ...(exceptId && { _id: { $ne: exceptId } }) }))) {
    throw new StaffError(409, 'IN_USE', 'Another account already uses that email address or phone number.');
  }
}

async function invite({ firstName, lastName, email, phoneNumber, role }, actorId) {
  if (!STAFF_ROLES.includes(role)) throw new StaffError(400, 'BAD_ROLE', 'Choose admin or support.');
  const person = { firstName, lastName, email: String(email).toLowerCase(), phoneNumber: cleanPhone(phoneNumber) };
  await assertFree(person);
  // The address is not marked verified: using the emailed link proves it.
  const user = new User({ ...person, role, status: 'active', isEmailVerified: false, password: randomPassword() });
  const token = user.generatePasswordResetToken();
  await user.save();
  return { user, mailed: await mail(user, token, 'invite', actorId), detail: { role } };
}

async function load(id) {
  const user = await User.findById(id);
  if (!user) throw new StaffError(404, 'NOT_FOUND', 'No such account.');
  return user;
}

/** Each returns { user, mailed?, detail? }. `actor` is the admin's id. */
const ACTIONS = new Map(Object.entries({
  /** New sign-in link; the old password and sessions stop working. */
  async 'reset-password'(user, _body, actor) {
    const token = await lockWithLink(user);
    return { user, mailed: await mail(user, token, 'reset', actor) };
  },

  /**
   * The same account, a new person: their name and phone, no old password, no
   * old authenticator, no old sessions. Records made by the account stay.
   */
  async handover(user, body, actor) {
    const next = { firstName: body.firstName, lastName: body.lastName, phoneNumber: cleanPhone(body.phoneNumber) };
    const email = body.email ? String(body.email).toLowerCase() : user.email;
    // Only a NEW number must be free: keeping the account's number is no conflict, even when
    // another account shares it (production has staff on the business line).
    const keepsPhone = next.phoneNumber === cleanPhone(user.phoneNumber);
    await assertFree({ email, phoneNumber: keepsPhone ? undefined : next.phoneNumber }, user._id);
    const from = `${user.firstName} ${user.lastName}`.trim();
    const token = await lockWithLink(user, {
      ...next,
      email,
      ...(email !== user.email && { isEmailVerified: false }),
      twoFactorEnabled: false,
      twoFactorSecret: undefined,
    });
    return { user, mailed: await mail(user, token, 'handover', actor), detail: { from, to: `${next.firstName} ${next.lastName}`, emailChanged: email !== user.email } };
  },

  /** For a lost phone. An admin must set it up again before doing anything. */
  async 'reset-2fa'(user) {
    user.set({ twoFactorEnabled: false, twoFactorSecret: undefined, passwordChangedAt: new Date(), refreshTokens: [] });
    await user.save({ validateModifiedOnly: true });
    endSessions(user._id);
    return { user };
  },

  async role(user, body) {
    if (![...STAFF_ROLES, 'customer'].includes(body.role)) throw new StaffError(400, 'BAD_ROLE', 'Choose admin, support or customer.');
    const from = user.role;
    if (from === body.role) throw new StaffError(409, 'NO_CHANGE', 'They already have that role.');
    user.set({ role: body.role, passwordChangedAt: new Date(), refreshTokens: [] }); // sign in again with the new rights
    await user.save({ validateModifiedOnly: true });
    endSessions(user._id);
    return { user, detail: { from, to: body.role } };
  },

  async deactivate(user) {
    const from = user.status || 'not set';
    user.set({ status: 'deactivated', passwordChangedAt: new Date(), refreshTokens: [] });
    await user.save({ validateModifiedOnly: true });
    endSessions(user._id);
    return { user, detail: { from, to: 'deactivated' } };
  },

  async activate(user) {
    if (!STAFF_ROLES.includes(user.role)) throw new StaffError(409, 'ROLE_FIRST', 'Give this account a role first.');
    const from = user.status || 'not set';
    user.set({ status: 'active' });
    await user.save({ validateModifiedOnly: true });
    return { user, detail: { from, to: 'active' } };
  },
}));

const NOT_ON_YOURSELF = new Set(['reset-2fa', 'role', 'deactivate', 'activate', 'reset-password']);

async function act(action, targetId, body, actorId) {
  const run = ACTIONS.get(action);
  if (typeof run !== 'function') throw new StaffError(404, 'NOT_FOUND', 'No such action.');
  if (NOT_ON_YOURSELF.has(action) && String(targetId) === String(actorId)) {
    throw new StaffError(409, 'SELF', 'You cannot do this to your own account. Ask another admin, or hand the account over.');
  }
  const user = await load(targetId);
  if (!isStaff(user)) throw new StaffError(409, 'NOT_STAFF', 'This is not a staff account. Use Users instead.');
  return run(user, body, actorId);
}

const audit = (entry) => AdminAudit.create(entry);
const recent = () =>
  AdminAudit.find({ action: /^staff\./ }).sort({ createdAt: -1 }).limit(50)
    .populate('actor', 'firstName lastName').populate('target', 'firstName lastName').lean();

module.exports = { STAFF_ROLES, PUBLIC_ROLES, isStaff, StaffError, list, invite, act, audit, recent, view, ACTION_NAMES: [...ACTIONS.keys()] };
