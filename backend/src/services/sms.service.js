/**
 * SMS Service — Africa's Talking, over its REST API.
 *
 * This used to go through the `africastalking` SDK. The SDK pulls in
 * `@hapi/joi`, which carries high-severity advisories with no fix, and the
 * production dependency audit in CI gates every deploy. One POST is all we
 * use, so it is made directly. Same env vars, same exported interface.
 *
 * Docs: https://developers.africastalking.com/docs/sms/sending/bulk
 */

const LIVE_URL = 'https://api.africastalking.com/version1/messaging';
const SANDBOX_URL = 'https://api.sandbox.africastalking.com/version1/messaging';
const TIMEOUT_MS = 15000;

// Per-recipient status codes AT treats as accepted for delivery.
const ACCEPTED_CODES = new Set([100, 101, 102]);

const endpointFor = (username) => (username === 'sandbox' ? SANDBOX_URL : LIVE_URL);

/**
 * Send one SMS. Resolves to { success: true, result } where result is AT's
 * parsed response body (the SDK returned the same shape). Throws when AT
 * refuses the request or accepts it for no recipient.
 */
exports.sendSMS = async (phoneNumber, message) => {
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;

  try {
    if (!username || !apiKey) {
      throw new Error('AT_USERNAME / AT_API_KEY are not configured');
    }

    const body = new URLSearchParams({
      username,
      to: phoneNumber,
      message,
      from: process.env.AT_SENDER_ID || 'DUMUWAKS',
    });

    const res = await fetch(endpointFor(username), {
      method: 'POST',
      headers: {
        apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    const text = await res.text();
    let result;
    try {
      result = JSON.parse(text);
    } catch {
      result = null;
    }

    if (!res.ok || !result) {
      // AT answers auth and validation failures as plain text.
      throw new Error(`Africa's Talking HTTP ${res.status}: ${text.slice(0, 120)}`);
    }

    const recipients = result.SMSMessageData?.Recipients || [];
    if (!recipients.some((r) => ACCEPTED_CODES.has(Number(r.statusCode)))) {
      const reason = recipients[0]?.status || result.SMSMessageData?.Message || 'no recipient accepted';
      throw new Error(`Africa's Talking refused the message: ${reason}`);
    }

    return { success: true, result };
  } catch (error) {
    // Message only: never log the number, the body or the key.
    console.error('SMS sending error:', error.message);
    throw new Error(`Failed to send SMS: ${error.message}`);
  }
};

/**
 * Send verification code
 */
exports.sendVerificationCode = async (phoneNumber, code) => {
  const message = `Your Dumu Waks verification code is: ${code}. Valid for 10 minutes. Do not share this code with anyone.`;
  return exports.sendSMS(phoneNumber, message);
};

/**
 * Send booking reminder
 */
exports.sendBookingReminder = async (phoneNumber, bookingNumber, date, time) => {
  const message = `Reminder: Your Dumu Waks booking ${bookingNumber} is scheduled for ${date} at ${time}. Thank you!`;
  return exports.sendSMS(phoneNumber, message);
};

/**
 * Send booking confirmation
 */
exports.sendBookingConfirmation = async (phoneNumber, bookingNumber) => {
  const message = `Your Dumu Waks booking ${bookingNumber} has been confirmed! The technician will contact you shortly.`;
  return exports.sendSMS(phoneNumber, message);
};

/**
 * Send technician arrival notification
 */
exports.sendTechnicianArrivalNotification = async (phoneNumber, technicianName) => {
  const message = `Good news! ${technicianName} is on the way to your location. They will arrive shortly.`;
  return exports.sendSMS(phoneNumber, message);
};

/**
 * Send payment confirmation
 */
exports.sendPaymentConfirmation = async (phoneNumber, amount, transactionNumber) => {
  const message = `Payment of KES ${amount} received successfully. Transaction: ${transactionNumber}. Thank you for using Dumu Waks!`;
  return exports.sendSMS(phoneNumber, message);
};

module.exports = exports;
