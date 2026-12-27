const Outreach = require('../models/Outreach');
const { CampaignSend } = require('../models/CampaignSend');
const sender = require('./email/campaignSender');
const outreach = require('./email/outreach');
const smsCampaign = require('./outreach/smsCampaign');
const line = require('./outreach/lineCampaigns');

/**
 * Works through every outreach an admin started, a few people per tick.
 * One tick at a time in this process; the per-person claim and the shared
 * pace in campaignSender.js keep it right even if two processes ran it.
 * Pacing, hours and consent are all decided there, not here.
 *
 * Email is sent here. SMS is sent by outreach/smsCampaign.js on the same tick.
 * WhatsApp is sent by the 0799 line itself; the tick only copies its progress.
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
    const docs = await Outreach.find({ status: 'sending', channel: { $nin: ['whatsapp', 'sms'] } }).sort({ startedAt: 1 });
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
  }
  try {
    done.push(...(await smsCampaign.tick({ ...(clock && { now: new Date(clock()) }), ...(sleep && { sleep }) })));
  } catch (e) {
    console.error(`[outreach] sms tick failed: ${e.message}`);
  }
  try {
    done.push(...(await refreshLine()));
  } catch (e) {
    console.error(`[outreach] line refresh failed: ${e.message}`);
  } finally {
    running = false;
  }
  return done;
}

/** Copy the line's progress onto each sending WhatsApp campaign; finish or pause it when the line has. */
async function refreshLine() {
  if (!line.configured()) return [];
  const out = [];
  const docs = await Outreach.find({ status: 'sending', channel: 'whatsapp' }).sort({ startedAt: 1 }).limit(10);
  for (const doc of docs) {
    try {
      const s = await line.status(doc);
      const set = {
        'line.status': s.status,
        'line.counts': s.counts,
        'line.skipped': s.skipped,
        'line.pausedReason': s.pausedReason || undefined,
        'line.checkedAt': new Date(),
      };
      if (s.status === 'sent') Object.assign(set, { status: 'done', finishedAt: new Date() });
      if (s.status === 'paused') Object.assign(set, { status: 'paused', stoppedReason: `0799 paused it: ${s.pausedReason || 'see the line'}`.slice(0, 80) });
      await Outreach.updateOne({ _id: doc._id, status: 'sending' }, { $set: set });
      out.push({ id: String(doc._id), line: s.status });
    } catch (e) {
      out.push({ id: String(doc._id), lineError: e.message });
    }
  }
  return out;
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

module.exports = { tick, start, stop: stopRunner, progress, refreshLine, PER_TICK };
