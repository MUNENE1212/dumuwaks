#!/usr/bin/env node
/**
 * Email campaigns. DRY BY DEFAULT: prints counts per version and why anyone is
 * skipped, never an address, and sends nothing.
 *
 *   node src/scripts/send-campaign.js [--campaign account-works]
 *   node src/scripts/send-campaign.js --proof director@... [--campaign <id>]
 *   node src/scripts/send-campaign.js --apply --campaign account-works --limit 5
 *   ... --retry-refused   also try again those the mail server clearly refused
 *
 * --proof and --apply refuse unless SPF, DKIM and DMARC resolve for the sender
 * domain and the mail login works. The other rules (consent, no duplicates,
 * 20 s apart, 40 a day, 08:00-18:00) are in services/email/campaignSender.js.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const { flushEmailLogs } = require('../services/email/log');
const { CAMPAIGNS } = require('../services/email/campaigns');

function parseArgs(argv) {
  const o = { apply: false, proof: null, campaign: null, limit: null, retryRefused: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--retry-refused') o.retryRefused = true;
    else if (a === '--proof') o.proof = argv[++i] || '';
    else if (a === '--campaign') o.campaign = argv[++i] || '';
    else if (a === '--limit') o.limit = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (o.campaign !== null && !Object.keys(CAMPAIGNS).includes(o.campaign)) {
    throw new Error(`--campaign must be one of ${Object.keys(CAMPAIGNS).join(', ')}`);
  }
  if (o.proof !== null && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(o.proof)) throw new Error('--proof needs one email address');
  if (o.proof !== null && o.apply) throw new Error('Use --proof or --apply, not both');
  if (o.apply && (!o.campaign || !(Number.isInteger(o.limit) && o.limit > 0))) {
    throw new Error('--apply needs --campaign <id> and --limit <n>');
  }
  if (o.retryRefused && !o.apply) throw new Error('--retry-refused only works with --apply');
  return o;
}

/** Throws, naming every record that is not right. */
async function assertCanSend({ checkMailDns, checkMail, env = process.env }) {
  const domain = String(env.EMAIL_FROM || '').split('@')[1];
  if (!domain) throw new Error('EMAIL_FROM is not set');
  const dns = await checkMailDns({ domain, selector: env.MAIL_DKIM_SELECTOR || 'mail', serverIp: env.MAIL_SERVER_IP || '69.164.244.165' });
  const bad = ['spf', 'dkim', 'dmarc'].filter((k) => dns[k]?.verdict !== 'ok');
  if (bad.length) throw new Error(`DNS for ${domain} is not ready: ${bad.map((k) => `${k.toUpperCase()} ${dns[k]?.verdict}`).join(', ')}. Nothing sent.`);
  const state = await checkMail();
  if (state !== 'ok') throw new Error(`The mail login does not work (${state}). Nothing sent.`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  const email = require('../services/email.service');
  const sender = require('../services/email/campaignSender');
  const { checkMailDns } = require('../services/mail/dnsCheck');

  if (opts.apply || opts.proof) await assertCanSend({ checkMailDns, checkMail: email.checkMail });
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  try {
    const ids = opts.campaign ? [opts.campaign] : Object.keys(CAMPAIGNS);
    if (opts.proof) {
      console.log(JSON.stringify(await sender.sendProof(opts.proof, { ids, sendEmail: email.sendEmail }), null, 2));
    } else if (opts.apply) {
      const result = await sender.runCampaign(opts.campaign, {
        limit: opts.limit,
        retryRefused: opts.retryRefused,
        sendEmail: email.sendEmail,
        onProgress: (p) => console.log(`sent ${p.sent}, refused ${p.refused}, unknown ${p.unknown}`),
      });
      console.log(JSON.stringify(result, null, 2));
      if (/failures/.test(result.stopped || '')) process.exitCode = 1;
    } else {
      for (const id of ids) console.log(JSON.stringify((await sender.plan(id)).report, null, 2));
      console.log('Dry run: nothing written or sent.');
    }
    // Log rows are written without waiting for them: wait for every one before closing the database
    await flushEmailLogs();
  } finally {
    await mongoose.disconnect();
    email._reset();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[send-campaign] ${e.message}`);
    process.exit(1);
  });
}

module.exports = { parseArgs, assertCanSend };
