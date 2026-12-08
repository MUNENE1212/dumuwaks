#!/usr/bin/env node
/**
 * Send fresh email-verification links to accounts that never got one that
 * worked (the old relay refused our login from October to December 2026).
 *
 * DRY BY DEFAULT. Without --apply it prints counts by role and writes and
 * sends nothing. Who gets mail is the director's call.
 *
 *   node src/scripts/resend-verification.js                                # counts only
 *   node src/scripts/resend-verification.js --apply --role technician --limit 5
 *
 * Rules:
 *   - only accounts that are unverified and active;
 *   - skips anyone sent a link in the last 24 h (emailVerificationSentAt),
 *     so re-running it is safe;
 *   - --apply needs --role and --limit, so nobody mails everyone by accident;
 *   - prints counts and roles only, never an address.
 */

require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');

const DAY_MS = 24 * 60 * 60 * 1000;
const ROLES = ['customer', 'technician', 'corporate', 'support', 'admin'];

function parseArgs(argv) {
  const opts = { apply: false, role: null, limit: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') opts.apply = true;
    else if (a === '--role') opts.role = argv[++i];
    else if (a === '--limit') opts.limit = parseInt(argv[++i], 10);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.role && !ROLES.includes(opts.role)) throw new Error(`--role must be one of ${ROLES.join(', ')}`);
  if (opts.apply && (!opts.role || !(opts.limit > 0))) {
    throw new Error('--apply needs --role <role> and --limit <n> (n > 0)');
  }
  return opts;
}

const eligibleFilter = (now, role) => ({
  isEmailVerified: { $ne: true },
  status: 'active',
  email: { $type: 'string' },
  $or: [{ emailVerificationSentAt: { $exists: false } }, { emailVerificationSentAt: { $lt: new Date(now - DAY_MS) } }],
  ...(role && { role }),
});

/**
 * @param users   the raw users collection
 * @param opts    from parseArgs
 * @param send    async (user, token) => void; the email service in real runs
 * @param now     clock, for tests
 */
async function run(users, opts, send, now = Date.now()) {
  const byRole = await users
    .aggregate([
      { $match: { isEmailVerified: { $ne: true } } },
      {
        $group: {
          _id: '$role',
          unverified: { $sum: 1 },
          active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          sentLast24h: { $sum: { $cond: [{ $gte: ['$emailVerificationSentAt', new Date(now - DAY_MS)] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  const eligible = await users.countDocuments(eligibleFilter(now, opts.role));
  const report = { mode: opts.apply ? 'apply' : 'dry-run', byRole, eligible, sent: 0, failed: 0 };
  if (!opts.apply) return report;

  const batch = await users
    .find(eligibleFilter(now, opts.role), { projection: { email: 1, firstName: 1, role: 1 } })
    .sort({ createdAt: 1 })
    .limit(opts.limit)
    .toArray();

  for (const user of batch) {
    const token = crypto.randomBytes(32).toString('hex');
    await users.updateOne(
      { _id: user._id },
      {
        $set: {
          emailVerificationToken: crypto.createHash('sha256').update(token).digest('hex'),
          emailVerificationExpires: new Date(now + DAY_MS),
        },
      }
    );
    try {
      await send(user, token);
      await users.updateOne({ _id: user._id }, { $set: { emailVerificationSentAt: new Date(now) } });
      report.sent++;
    } catch (e) {
      report.failed++;
      console.error(`[resend-verification] send failed: ${e.mailState || e.code || 'error'}`);
    }
  }
  return report;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(uri);
  try {
    const { sendVerificationEmail } = require('../services/email.service');
    const report = await run(mongoose.connection.db.collection('users'), opts, sendVerificationEmail);
    console.log(JSON.stringify(report, null, 2));
    if (!opts.apply) console.log('Dry run: nothing written or sent. Add --apply --role <role> --limit <n> to send.');
  } finally {
    await mongoose.disconnect();
    require('../services/email.service')._reset();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[resend-verification] ${e.message}`);
    process.exit(1);
  });
}

module.exports = { run, parseArgs, eligibleFilter };
