const Outreach = require('../../models/Outreach');
const { CampaignSend } = require('../../models/CampaignSend');
const { kenyaTime } = require('../email/campaigns');
const phone = require('./phone');
const provider = require('../sms/provider');

/**
 * Sends SMS campaigns, a few people per tick, once a provider is set up
 * (services/sms/provider.js). The same ledger as email (CampaignSend, campaign
 * "outreach:<id>", claimed before the send, never sent twice) and the same
 * shape of rules: 08:00-18:00 Kenyan time, a daily cap across every SMS
 * campaign, a gap between texts, and a pause after 3 failures in a row.
 *
 * Who gets one and what it says: services/outreach/phone.js.
 */

const OPEN_HOUR = 8;
const CLOSE_HOUR = 18;
const PER_TICK = 10;
const GAP_MS = 3000;
const MAX_FAILURES_IN_A_ROW = 3;
const dailyCap = () => Math.max(1, Number(process.env.SMS_DAILY_CAP) || 100);

const campaignId = (doc) => `outreach:${doc._id}`;

async function sentToday(now) {
  const docs = await Outreach.find({ channel: 'sms' }).select('_id').lean();
  if (!docs.length) return 0;
  const { ymd } = kenyaTime(now);
  const start = new Date(`${ymd}T00:00:00+03:00`);
  return CampaignSend.countDocuments({ campaign: { $in: docs.map(campaignId) }, status: { $in: ['sent', 'claimed', 'unknown'] }, claimedAt: { $gte: start } });
}

async function pause(doc, reason) {
  await Outreach.updateOne({ _id: doc._id, status: 'sending' }, { $set: { status: 'paused', stoppedReason: String(reason).slice(0, 80) } });
}

/** One pass over every sending SMS campaign. Returns what it did, for tests. */
async function tick({ now = new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const out = [];
  const docs = await Outreach.find({ status: 'sending', channel: 'sms' }).sort({ startedAt: 1 });
  if (!docs.length) return out;

  const hour = kenyaTime(now).hour;
  if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) return [{ waited: 'outside_hours' }];
  let room = dailyCap() - (await sentToday(now));
  if (room <= 0) return [{ waited: 'daily_cap' }];

  for (const doc of docs) {
    const why = provider.notReady() || phone.problem(doc);
    if (why) {
      await pause(doc, why);
      out.push({ id: String(doc._id), stopped: why });
      continue;
    }
    const { people } = await phone.plan(doc, 'sms');
    const done = new Set((await CampaignSend.find({ campaign: campaignId(doc) }).select('user').lean()).map((r) => String(r.user)));
    const left = people.filter((p) => !done.has(String(p.user)));
    if (!left.length) {
      await Outreach.updateOne({ _id: doc._id, status: 'sending' }, { $set: { status: 'done', finishedAt: now } });
      out.push({ id: String(doc._id), done: true });
      continue;
    }
    const sms = provider.current();
    let failures = 0;
    let sent = 0;
    for (const p of left.slice(0, Math.min(PER_TICK, room))) {
      let row;
      try {
        row = await CampaignSend.create({ campaign: campaignId(doc), user: p.user, version: 'sms', status: 'claimed', claimedAt: now });
      } catch (e) {
        if (e.code === 11000) continue; // another run has them
        throw e;
      }
      try {
        const r = await sms.send(`+${p.phone}`, phone.smsText(doc.body, p.name, provider.optOut()));
        await CampaignSend.updateOne({ _id: row._id }, { $set: { status: 'sent', messageId: r?.id, finishedAt: new Date() } });
        sent += 1;
        room -= 1;
        failures = 0;
      } catch (e) {
        // Refused by the provider: nothing went. Anything else may have: never resent.
        const refused = /refused|rejected|invalid|not configured|4\d\d/i.test(String(e.message));
        await CampaignSend.updateOne({ _id: row._id }, { $set: { status: refused ? 'refused' : 'unknown', failure: String(e.message).slice(0, 120), finishedAt: new Date() } });
        failures += 1;
        if (failures >= MAX_FAILURES_IN_A_ROW) {
          await pause(doc, 'the SMS provider failed 3 times in a row');
          break;
        }
      }
      if (sent && GAP_MS) await sleep(GAP_MS);
    }
    out.push({ id: String(doc._id), sent, failures });
    if (room <= 0) break;
  }
  return out;
}

module.exports = { tick, campaignId, dailyCap, OPEN_HOUR, CLOSE_HOUR, PER_TICK };
