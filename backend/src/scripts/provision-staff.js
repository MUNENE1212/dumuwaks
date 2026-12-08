#!/usr/bin/env node
/**
 * Put the admin and customer-care accounts on DumuWaks' own mailboxes.
 *
 * Measured 2026-12-08: the 2 admins (@ementech.co.ke) and 2 'employee' users
 * had no `status` field, so login refused them ("Account is undefined");
 * 'employee' is not a role this schema allows; no 'support' account existed.
 *
 * DRY BY DEFAULT: prints what it would do, writes and sends nothing.
 *
 *   node src/scripts/provision-staff.js
 *   node src/scripts/provision-staff.js --apply \
 *     --admin-name "First Last" --admin-phone 07xxxxxxxx \
 *     --support-name "First Last" --support-phone 07xxxxxxxx
 *   node src/scripts/provision-staff.js --apply --retire-old-admins
 *   node src/scripts/provision-staff.js --apply --map-employee-to support|inactive
 *
 * What --apply does to the two staff accounts:
 *   - upserts admin@dumuwaks.co.ke (role admin) and support@dumuwaks.co.ke (role support);
 *   - NEVER sets a known password: a random one nobody sees, so the account
 *     cannot be used until the owner sets their own;
 *   - marks the email verified (we own the mailbox) and the account active;
 *   - emails a password-reset link to the mailbox. Opening it in the new
 *     mailbox proves the mail path and the reset flow in one act. A link that
 *     is still valid is not sent again, so a second --apply changes nothing.
 *
 * --retire-old-admins sets the old admins inactive (never deletes). It refuses
 * unless another active admin with 2FA on has logged in within the last 24 h.
 *
 * Prints roles, domains, dates and counts. Never a personal address.
 */

require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');

const DOMAIN = 'dumuwaks.co.ke';
const STAFF = [
  { key: 'admin', email: `admin@${DOMAIN}`, role: 'admin' },
  { key: 'support', email: `support@${DOMAIN}`, role: 'support' },
];
const DAY_MS = 24 * 60 * 60 * 1000;

function parseArgs(argv) {
  const o = { apply: false, retireOldAdmins: false, mapEmployeeTo: null, names: {}, phones: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--retire-old-admins') o.retireOldAdmins = true;
    else if (a === '--map-employee-to') o.mapEmployeeTo = argv[++i];
    else if (a === '--admin-name') o.names.admin = argv[++i];
    else if (a === '--support-name') o.names.support = argv[++i];
    else if (a === '--admin-phone') o.phones.admin = argv[++i];
    else if (a === '--support-phone') o.phones.support = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o.mapEmployeeTo && !['support', 'inactive'].includes(o.mapEmployeeTo)) {
    throw new Error('--map-employee-to must be support or inactive');
  }
  return o;
}

const domainOf = (email) => String(email || '').split('@')[1] || '(none)';
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'never');
const lastLoginOf = (u) => {
  const fromHistory = (u.loginHistory || []).map((h) => h && h.timestamp).filter(Boolean).sort((a, b) => b - a)[0];
  const candidates = [u.lastLogin, fromHistory].filter(Boolean).map((d) => new Date(d));
  return candidates.sort((a, b) => b - a)[0] || null;
};
const isActive = (u) => u.status === 'active';
const splitName = (full, fallbackFirst) => {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || fallbackFirst, lastName: parts.slice(1).join(' ') || 'DumuWaks' };
};
const describe = (u) => ({
  role: u.role,
  domain: domainOf(u.email),
  created: day(u.createdAt),
  lastLogin: day(lastLoginOf(u)),
  status: u.status || '(missing)',
  twoFactor: Boolean(u.twoFactorEnabled),
});

/**
 * @param User   the Mongoose model
 * @param opts   from parseArgs
 * @param deps   { sendReset(user, token), now }
 */
async function run(User, opts, deps = {}) {
  const now = deps.now || Date.now();
  const plan = { mode: opts.apply ? 'apply' : 'dry-run', staff: [], oldAdmins: [], employees: [], actions: [] };
  const act = (what) => plan.actions.push(what);

  // ---- the two staff accounts ----
  for (const s of STAFF) {
    const existing = await User.findOne({ email: s.email }).select('+passwordResetExpires').lean();
    const resetStillValid = existing && existing.passwordResetExpires && new Date(existing.passwordResetExpires).getTime() > now;
    const hasLoggedIn = existing && Boolean(lastLoginOf(existing));
    plan.staff.push({ account: `${s.key}@ (${DOMAIN})`, exists: Boolean(existing), ...(existing && describe(existing)) });

    if (!existing) {
      act(`create ${s.key}@ with role ${s.role}, email verified, active, unusable password; send a reset link`);
      if (!opts.apply) continue;
      const phone = opts.phones[s.key];
      if (!phone) throw new Error(`--${s.key}-phone is required to create ${s.key}@`);
      const user = new User({
        ...splitName(opts.names[s.key], s.key === 'admin' ? 'Admin' : 'Support'),
        email: s.email,
        phoneNumber: phone.replace(/[\s-]/g, ''),
        password: crypto.randomBytes(48).toString('base64'), // nobody knows it; hashed on save
        role: s.role,
        status: 'active',
        isEmailVerified: true,
      });
      const token = user.generatePasswordResetToken();
      await user.save();
      await deps.sendReset(user, token);
      act(`  sent a reset link to ${s.key}@`);
      continue;
    }

    const fix = {};
    if (existing.role !== s.role) fix.role = s.role;
    if (existing.status !== 'active') fix.status = 'active';
    if (!existing.isEmailVerified) fix.isEmailVerified = true;
    if (opts.names[s.key]) Object.assign(fix, splitName(opts.names[s.key]));
    if (Object.keys(fix).length) act(`update ${s.key}@: ${Object.keys(fix).join(', ')}`);
    if (hasLoggedIn) act(`${s.key}@ has logged in before; no reset link sent`);
    else if (resetStillValid) act(`${s.key}@ already has a valid reset link; not sent again`);
    else act(`send a reset link to ${s.key}@`);

    if (!opts.apply) continue;
    if (Object.keys(fix).length) await User.updateOne({ _id: existing._id }, { $set: fix });
    if (!hasLoggedIn && !resetStillValid) {
      const user = await User.findById(existing._id);
      const token = user.generatePasswordResetToken();
      await User.updateOne(
        { _id: user._id },
        { $set: { passwordResetToken: user.passwordResetToken, passwordResetExpires: user.passwordResetExpires } }
      );
      await deps.sendReset(user, token);
    }
  }

  // ---- old admins ----
  const staffEmails = STAFF.map((s) => s.email);
  const oldAdmins = await User.find({ role: 'admin', email: { $nin: staffEmails } }).lean();
  plan.oldAdmins = oldAdmins.map(describe);

  if (opts.retireOldAdmins) {
    const toRetire = oldAdmins.filter((u) => u.status !== 'deactivated' || u.isActive !== false);
    const working = await User.find({
      role: 'admin',
      status: 'active',
      twoFactorEnabled: true,
      _id: { $nin: oldAdmins.map((u) => u._id) },
    }).lean();
    const recent = working.filter((u) => {
      const t = lastLoginOf(u);
      return t && now - t.getTime() <= DAY_MS;
    });
    if (!recent.length) {
      act(`REFUSED: retire ${toRetire.length} old admin(s): no other active admin with 2FA has logged in within 24 h`);
      plan.refused = 'NO_RECENT_ADMIN';
    } else {
      act(`retire ${toRetire.length} old admin(s): status deactivated, isActive false (not deleted)`);
      if (opts.apply && toRetire.length) {
        await User.collection.updateMany(
          { _id: { $in: toRetire.map((u) => u._id) } },
          { $set: { status: 'deactivated', isActive: false } }
        );
      }
    }
  }

  // ---- 'employee' users (a role the schema does not allow) ----
  // Read and written through the raw collection: the model refuses this role.
  const employees = await User.collection.find({ role: 'employee' }).toArray();
  plan.employees = employees.map(describe);
  if (opts.mapEmployeeTo && employees.length) {
    const set = opts.mapEmployeeTo === 'support'
      ? { role: 'support', status: 'active' }
      : { role: 'customer', status: 'deactivated', isActive: false };
    act(`map ${employees.length} employee user(s) to ${opts.mapEmployeeTo}: ${JSON.stringify(set)}`);
    if (opts.apply) await User.collection.updateMany({ role: 'employee' }, { $set: set });
  } else if (employees.length) {
    act(`${employees.length} employee user(s) left as they are: the director decides (--map-employee-to support|inactive)`);
  }

  return plan;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(process.env.MONGODB_URI);
  const email = require('../services/email.service');
  try {
    const User = require('../models/User');
    const plan = await run(User, opts, { sendReset: email.sendPasswordResetEmail });
    console.log(JSON.stringify(plan, null, 2));
    if (!opts.apply) console.log('Dry run: nothing written or sent. Add --apply to do it.');
    if (plan.refused) process.exitCode = 2;
  } finally {
    await mongoose.disconnect();
    email._reset();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[provision-staff] ${e.message}`);
    process.exit(1);
  });
}

module.exports = { run, parseArgs, STAFF, lastLoginOf };
