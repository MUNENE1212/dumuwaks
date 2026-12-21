#!/usr/bin/env node
/**
 * For when no admin can get in: a lost phone, or the only admin has left.
 * Run on the server. It removes two-step login from ONE staff account, blocks
 * its old password and sessions, and emails that account's own address a link.
 * It shows no password and no link.
 *
 *   node src/scripts/recover-staff.js --email admin@dumuwaks.co.ke            # check only
 *   node src/scripts/recover-staff.js --email admin@dumuwaks.co.ke --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function recover(email, apply) {
  const User = require('../models/User');
  const staff = require('../services/staff.service');
  const user = await User.findOne({ email: String(email).toLowerCase() });
  if (!user || !staff.STAFF_ROLES.includes(user.role)) throw new Error('No staff account has that address');
  if (!apply) return { found: true, role: user.role, status: user.status, twoFactor: Boolean(user.twoFactorEnabled), applied: false };
  await staff.act('reset-2fa', user._id, {}, null);
  const { mailed } = await staff.act('reset-password', user._id, {}, null);
  await staff.audit({ action: 'staff.recover', target: user._id, detail: { mailed } });
  return { role: user.role, applied: true, mailed };
}

if (require.main === module) {
  const i = process.argv.indexOf('--email');
  const email = i > 0 ? process.argv[i + 1] : null;
  (async () => {
    if (!email) throw new Error('--email <address> is required');
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    const out = await recover(email, process.argv.includes('--apply'));
    console.log(JSON.stringify(out));
    if (!out.applied) console.log('Nothing changed. Add --apply.');
    await new Promise((r) => setTimeout(r, 500)); // let the mail log land
    await mongoose.disconnect();
    require('../services/email.service')._reset();
  })().catch((e) => {
    console.error(`[recover-staff] ${e.message}`);
    process.exit(1);
  });
}
module.exports = { recover };
