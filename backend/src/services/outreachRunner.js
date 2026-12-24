const Outreach = require('../models/Outreach');
const { CampaignSend } = require('../models/CampaignSend');
const sender = require('./email/campaignSender');
const outreach = require('./email/outreach');

/**
 * Works through every outreach an admin started, a few people per tick.
 * One tick at a time in this process; the per-person claim and the shared
 * pace in campaignSender.js keep it right even if two processes ran it.
 * Pacing, hours and consent are all decided there, not here.
 */

const TICK_MS = 60 * 1000;
const PER_TICK = 3; // with 20 s between mails, a tick lasts about a minute

let timer = null;
let running = false;

/** Sent / failed / waiting counts for one outreach, from the per-person rows. */
async function progress(doc) {
  const rows = await CampaignSend.aggregate([
    { $match: { campaign: outreach.campaignId(doc) } },
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  const out = { sent: 0, refused: 0, unknown: 0, claimed: 0 };
  for (const r of rows) out[r._id] = r.n;
  return out;
}

async function stop(doc, status, reason) {
  await Outreach.updateOne(
    { _id: doc._id, status: 'sending' },
    { $set: { status, stoppedReason: reason, ...(status === 'done' && { finishedAt: new Date() }) } }
  );
}

/** One pass over everything that is sending. Returns what it did, for tests. */
async function tick({ sendEmail = require('./email.service').sendEmail, clock, sleep } = {}) {
  if (running) return [];
  running = true;
  const done = [];
  try {
    const docs = await Outreach.find({ status: 'sending' }).sort({ startedAt: 1 });
    for (const doc of docs) {
      const campaign = outreach.build(doc);
      const id = outreach.campaignId(doc);
      const why = campaign.blocked();
      if (why) {
        await stop(doc, 'paused', why.slice(0, 80));
        done.push({ id: String(doc._id), stopped: why });
        continue;
      }
      const { report } = await sender.plan(id, campaign);
      if (report.total === 0) {
        await stop(doc, 'done', null);
        done.push({ id: String(doc._id), done: true });
        continue;
      }
      const result = await sender.runCampaign(id, { limit: PER_TICK, sendEmail, campaign, ...(clock && { clock }), ...(sleep && { sleep }) });
      if (/failures/.test(result.stopped || '')) await stop(doc, 'paused', 'the mail server failed 3 times in a row');
      done.push({ id: String(doc._id), ...result });
      // Outside hours or at the daily cap nobody else can send either.
      if (result.stopped === 'outside_hours' || result.stopped === 'daily_cap') break;
    }
  } catch (e) {
    console.error(`[outreach] tick failed: ${e.message}`);
  } finally {
    running = false;
  }
  return done;
}

function start() {
  if (timer || process.env.OUTREACH_RUNNER === 'off') return;
  timer = setInterval(() => tick(), TICK_MS);
  timer.unref?.();
}

function stopRunner() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { tick, start, stop: stopRunner, progress, PER_TICK };
