const socketIO = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const lifecycle = require('./lifecycle');
const { registerTrackingHandlers } = require('../socketHandlers/tracking.handler');
const { registerBookingNotificationHandlers } = require('../socketHandlers/bookingNotification.handler');
const { registerMessagingHandlers } = require('../socketHandlers/messaging.handler');
const { registerAvailabilityHandlers } = require('../socketHandlers/availability.handler');
const { registerPricingHandlers } = require('../socketHandlers/pricing.handler');
const { registerAnalyticsHandlers } = require('../socketHandlers/analytics.handler');
const { requireParticipant, requireBookingParty } = require('../socketHandlers/guards');

/**
 * Socket.IO Configuration
 * Handles real-time communication for messages, notifications, and live updates
 */

let io;

/**
 * Initialize Socket.IO
 */
/**
 * Make every listener on `socket` unable to take the process down. In
 * production an uncaught exception or an unhandled rejection ends the server
 * (server.js), and a listener runs on whatever a client sends. The error is
 * logged by name and event only, never the payload.
 */
function containListeners(socket) {
  const on = socket.on.bind(socket);
  socket.on = (event, listener) => on(event, (...args) => {
    const fail = (e) => console.error(`[socket] ${String(event).slice(0, 40)} failed: ${e && e.name ? e.name : 'Error'}`);
    try {
      const out = listener(...args);
      if (out && typeof out.catch === 'function') out.catch(fail);
    } catch (e) {
      fail(e);
    }
  });
  return socket;
}
exports.containListeners = containListeners;

const DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5173', 'http://localhost:5174'];

exports.initializeSocket = (server) => {
  io = socketIO(server, {
    cors: {
      origin: [
        process.env.CLIENT_WEB_URL,
        'https://dumuwaks.co.ke',
        'https://www.dumuwaks.co.ke',
        'https://dumuwaks.ementech.co.ke',
        'https://api.ementech.co.ke',
        // Local pages only outside production
        ...(process.env.NODE_ENV === 'production' ? [] : DEV_ORIGINS),
      ].filter(Boolean),
      methods: ['GET', 'POST'],
      credentials: true
    },
    pingTimeout: 60000,
    pingInterval: 25000
  });

  // First, before any handler module adds a listener
  io.use((socket, next) => {
    containListeners(socket);
    next();
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];

      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('-password');

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      // Same rules as the HTTP protect middleware: an inactive account, a
      // logged-out token, or a token from before a password reset is refused.
      if (user.status !== 'active') {
        return next(new Error('Authentication error: Account not active'));
      }
      if (user.passwordChangedAt && decoded.iat &&
          decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
        return next(new Error('Authentication error: Password changed'));
      }
      try {
        if (await require('./redis').get(`bl:${token}`)) {
          return next(new Error('Authentication error: Token revoked'));
        }
      } catch (_) {
        // Redis unavailable: same fail-open as the HTTP middleware
      }

      socket.userId = user._id.toString();
      socket.user = user;
      next();
    } catch (error) {
      next(new Error('Authentication error: Invalid token'));
    }
  });

  // Connection handler
  io.on('connection', (socket) => {
    // Join user's personal room
    socket.join(socket.userId);

    // Support and admin share a room for desk-wide events (WhatsApp requests)
    if (['support', 'admin'].includes(socket.user?.role)) {
      socket.join('staff');
    }

    // Update user online status
    updateUserOnlineStatus(socket.userId, true);

    // Conversation rooms. The app sends conversation:join; join_conversation is the older name.
    const joinConversation = async (conversationId) => {
      try {
        if (!(await requireParticipant(socket, conversationId))) {
          return socket.emit('error', { message: 'Not a participant in this conversation' });
        }
        socket.join(`conversation:${conversationId}`);
      } catch (error) {
        socket.emit('error', { message: 'Failed to join conversation' });
      }
      return undefined;
    };
    const leaveConversation = (conversationId) => socket.leave(`conversation:${conversationId}`);
    socket.on('join_conversation', joinConversation);
    socket.on('conversation:join', joinConversation);
    socket.on('leave_conversation', leaveConversation);
    socket.on('conversation:leave', leaveConversation);

    // Older typing events: only from someone in the conversation
    const relayTyping = (event) => async ({ conversationId } = {}) => {
      try {
        if (!(await requireParticipant(socket, conversationId))) return;
        socket.to(`conversation:${conversationId}`).emit(event, { userId: socket.userId, conversationId });
      } catch (_) {
        /* ignore: typing is best effort */
      }
    };
    socket.on('typing', relayTyping('user_typing'));
    socket.on('stop_typing', relayTyping('user_stop_typing'));

    // Booking rooms: its customer, its technician, or staff
    socket.on('subscribe_booking', async (bookingId) => {
      try {
        if (!(await requireBookingParty(socket, bookingId))) {
          return socket.emit('error', { message: 'Not authorized for this booking' });
        }
        socket.join(`booking:${bookingId}`);
      } catch (error) {
        socket.emit('error', { message: 'Failed to subscribe to booking' });
      }
      return undefined;
    });

    socket.on('unsubscribe_booking', (bookingId) => {
      socket.leave(`booking:${bookingId}`);
    });

    // Location goes through tracking:* (tracking.handler.js), which checks the technician.
    // The old update_location relay checked nothing and is gone.

    // Handle disconnect
    // Offline only when their last device has gone: closing one tab keeps the phone online
    socket.on('disconnect', async () => {
      // A deploy: they are reconnecting to the new process, not going offline
      if (lifecycle.isShuttingDown()) return;
      try {
        const left = await io.in(socket.userId).fetchSockets();
        if (left.length === 0) updateUserOnlineStatus(socket.userId, false);
      } catch (_) {
        updateUserOnlineStatus(socket.userId, false);
      }
    });

    // Handle errors
    socket.on('error', (error) => {
      console.error(`Socket error for user ${socket.userId}:`, error);
    });
  });

  // Register tracking handlers for real-time technician location tracking
  registerTrackingHandlers(io);

  // Register booking notification handlers for real-time booking status updates
  registerBookingNotificationHandlers(io);

  // Register messaging handlers for real-time messaging features
  registerMessagingHandlers(io);

  // Register availability handlers for real-time availability & queue system
  registerAvailabilityHandlers(io);

  // Register pricing handlers for real-time pricing & negotiation
  registerPricingHandlers(io);

  // Register analytics handlers for real-time admin dashboard
  registerAnalyticsHandlers(io);

  console.log('✅ Socket.IO initialized');
  return io;
};

/**
 * Get Socket.IO instance
 */
exports.getIO = () => {
  if (!io) {
    throw new Error('Socket.IO not initialized');
  }
  return io;
};

/**
 * Emit event to specific user
 */
exports.emitToUser = (userId, event, data) => {
  if (!io) return;
  io.to(userId).emit(event, data);
};

/**
 * Emit event to conversation
 */
exports.emitToConversation = (conversationId, event, data) => {
  if (!io) return;
  io.to(`conversation:${conversationId}`).emit(event, data);
};

/**
 * Emit event to booking subscribers
 */
exports.emitToBooking = (bookingId, event, data) => {
  if (!io) return;
  io.to(`booking:${bookingId}`).emit(event, data);
};

/**
 * Emit event to support and admin staff
 */
exports.emitToStaff = (event, data) => {
  if (!io) return;
  io.to('staff').emit(event, data);
};

/**
 * Drop every open connection of one user, on any device. The handshake then
 * refuses them if their account or session is no longer valid.
 */
exports.disconnectUser = (userId) => {
  if (!io) return;
  io.in(String(userId)).disconnectSockets(true);
};

/**
 * Broadcast to all connected users
 */
/** Take someone out of a conversation's room on every device, at once. */
exports.leaveConversationRoom = (userId, conversationId) => {
  if (!io) return;
  io.in(String(userId)).socketsLeave(`conversation:${conversationId}`);
};

exports.broadcast = (event, data) => {
  if (!io) return;
  io.emit(event, data);
};

/**
 * Send new message notification
 */
exports.sendNewMessage = (conversationId, message) => {
  this.emitToConversation(conversationId, 'new_message', message);
};

/**
 * Send booking update notification
 */
exports.sendBookingUpdate = (bookingId, update) => {
  this.emitToBooking(bookingId, 'booking_update', update);
};

/**
 * Send notification to user
 */
exports.sendNotification = (userId, notification) => {
  this.emitToUser(userId, 'notification', notification);
};

/**
 * Update user online status
 */
const updateUserOnlineStatus = async (userId, isOnline) => {
  try {
    await User.findByIdAndUpdate(userId, {
      isOnline,
      ...(isOnline ? {} : { lastSeen: new Date() })
    });
  } catch (error) {
    console.error('Error updating user online status:', error);
  }
};

/**
 * Get online users count
 */
exports.getOnlineUsersCount = () => {
  if (!io) return 0;
  return io.sockets.sockets.size;
};

/**
 * Check if user is online
 */
exports.isUserOnline = (userId) => {
  if (!io) return false;
  const userSockets = io.sockets.adapter.rooms.get(userId);
  return userSockets && userSockets.size > 0;
};

module.exports = exports;
