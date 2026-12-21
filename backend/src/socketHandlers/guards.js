/**
 * Who may act on a conversation or booking over a socket. Every event that
 * reaches other people goes through one of these. They read the database
 * each time, so a removal or a suspension counts from the next event.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Conversation = require('../models/Conversation');
const Booking = require('../models/Booking');

const STAFF = ['support', 'admin'];
const valid = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && String(new mongoose.Types.ObjectId(v)) === v;

/** The socket's person, if their account is still active. */
async function activeUser(socket) {
  const u = await User.findById(new mongoose.Types.ObjectId(socket.userId)).select('status role').lean();
  return u && u.status === 'active' ? u : null;
}

/** The conversation, if this socket's person is active and takes part in it; otherwise null. */
async function requireParticipant(socket, conversationId) {
  if (!valid(String(conversationId || ''))) return null;
  const [user, conversation] = await Promise.all([
    activeUser(socket),
    Conversation.findOne({ _id: new mongoose.Types.ObjectId(String(conversationId)), 'participants.user': new mongoose.Types.ObjectId(socket.userId) }),
  ]);
  return user && conversation ? conversation : null;
}

/** The booking, if this socket's person is active and its customer, its technician, or staff. */
async function requireBookingParty(socket, bookingId) {
  if (!valid(String(bookingId || ''))) return null;
  const [user, booking] = await Promise.all([activeUser(socket), Booking.findById(new mongoose.Types.ObjectId(String(bookingId))).select('customer technician status')]);
  if (!user || !booking) return null;
  const party = [String(booking.customer), String(booking.technician)].includes(socket.userId) || STAFF.includes(user.role);
  return party ? booking : null;
}

module.exports = { activeUser, requireParticipant, requireBookingParty, valid, STAFF };
