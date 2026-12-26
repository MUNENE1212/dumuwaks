/**
 * Mirrors in-app notifications to WhatsApp, through the Emen line (0799).
 *
 * notification.service.createNotification() calls deliver() for every
 * notification it stores. Only transactional types are offered -- the things a
 * customer or technician would otherwise miss while away from the app -- and
 * only to people who have not switched the channel off here. The line then
 * applies its own rules (config/whatsapp.js, config.line) and may refuse: the
 * person never wrote to 0799, sent STOP, it is the middle of the night, or
 * they have had enough today. A refusal is not a failure: the notification is
 * still in the app and the email.
 */

const config = require('../../config/whatsapp');
const User = require('../../models/User');
const Notification = require('../../models/Notification');
const { toWhatsAppNumber } = require('../../utils/phone');
const logger = require('../../utils/logger');

/** Notification type → preference bucket in User.notificationPreferences.whatsapp */
const BUCKET = {
  booking_created: 'bookings',
  booking_assigned: 'bookings',
  booking_accepted: 'bookings',
  booking_rejected: 'bookings',
  booking_cancelled: 'bookings',
  booking_reminder: 'bookings',
  booking_en_route: 'bookings',
  booking_arrived: 'bookings',
  booking_completed: 'bookings',
  counter_offer_submitted: 'bookings',
  counter_offer_accepted: 'bookings',
  counter_offer_rejected: 'bookings',
  completion_requested: 'bookings',
  completion_confirmed: 'bookings',
  completion_rejected: 'bookings',
  payment_received: 'payments',
  payment_failed: 'payments',
  payout_processed: 'payments',
  refund_processed: 'payments',
  booking_fee_required: 'payments',
  new_message: 'messages',
};

const DEFAULTS = { bookings: true, payments: true, messages: false };

/** The deep link for this notification on the site, or ''. */
function linkFor(notification) {
  const id = notification.relatedBooking?._id || notification.relatedBooking;
  const path = id ? `/bookings/${id}` : notification.category === 'payment' ? '/dashboard' : null;
  return path ? `${config.siteUrl}${path}` : '';
}

function shouldSend(notification, user) {
  const bucket = BUCKET[notification.type];
  if (!bucket) return false;
  // WhatsApp is off as a way to reach them at all (services/contactPrefs.js)
  if (user?.contactChannels?.whatsapp === false) return false;
  const pref = user?.notificationPreferences?.whatsapp?.[bucket];
  return pref === undefined ? DEFAULTS[bucket] : Boolean(pref);
}

async function mark(notification, set) {
  try {
    await Notification.updateOne({ _id: notification._id }, { $set: set });
  } catch (_) {
    /* recording the outcome is best-effort */
  }
}

/**
 * Offer one notification to the Emen line. Never throws: WhatsApp must not be
 * able to break the booking or payment flow that raised the notification.
 */
async function deliver(notification) {
  if (!config.lineConfigured() || !notification || !BUCKET[notification.type]) return { sent: false, reason: 'skipped' };

  try {
    const user = await User.findById(notification.recipient).select('phoneNumber notificationPreferences contactChannels.whatsapp').lean();
    const number = toWhatsAppNumber(user?.phoneNumber, config.defaultCountryCode);
    if (!number) return { sent: false, reason: 'no-phone' };
    if (!shouldSend(notification, user)) return { sent: false, reason: 'preference' };

    const res = await fetch(config.line.updatesUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(config.line.timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.line.token}` },
      body: JSON.stringify({
        brand: 'dumuwaks',
        phone: number,
        type: notification.type,
        title: String(notification.title || '').slice(0, 120),
        body: String(notification.body || '').slice(0, 1000),
        link: linkFor(notification) || undefined,
        key: `dw-notif-${notification._id}`,
      }),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok || !data?.success) throw new Error(`the line answered ${res.status}`);

    if (data.sent) {
      await mark(notification, { 'deliveryStatus.whatsapp.sent': true, 'deliveryStatus.whatsapp.sentAt': new Date() });
      return { sent: true };
    }
    // The line's own rules said no (never wrote, STOP, quiet hours, cap): not an error.
    await mark(notification, { 'deliveryStatus.whatsapp.skipped': data.reason || 'refused' });
    return { sent: false, reason: data.reason || 'refused' };
  } catch (error) {
    logger.warn(`whatsapp: notification ${notification._id} not handed to the Emen line: ${error.message}`);
    await mark(notification, { 'deliveryStatus.whatsapp.failed': true, 'deliveryStatus.whatsapp.error': String(error.message).slice(0, 200) });
    return { sent: false, reason: 'error', error: error.message };
  }
}

module.exports = { deliver, linkFor, shouldSend, BUCKET };
