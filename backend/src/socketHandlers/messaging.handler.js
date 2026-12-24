/**
 * Messaging over sockets: delivery and read receipts, typing, reactions,
 * edits, presence and voice-note progress. Every event checks that the
 * sender is an active participant (guards.js), and anything sent to a room
 * goes to the room of the message's own conversation, never one the client names.
 *
 * Messages themselves are sent through the API (POST /api/v1/messages).
 *
 * @module socketHandlers/messaging.handler
 */
const mongoose = require('mongoose');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const { requireParticipant, valid } = require('./guards');

const room = (conversationId) => `conversation:${conversationId}`;
const PRESENCE = ['online', 'away', 'offline'];

/** The message, if it exists and this socket's person is an active participant in its conversation. */
async function messageFor(socket, messageId) {
  if (!valid(String(messageId || ''))) return null;
  const message = await Message.findById(new mongoose.Types.ObjectId(String(messageId)));
  if (!message) return null;
  const conversation = await requireParticipant(socket, String(message.conversation));
  return conversation ? { message, conversation } : null;
}

/** Clear one person's unread count and tell every device they have. */
async function markConversationRead(io, userId, conversationId) {
  const me = new mongoose.Types.ObjectId(userId);
  const cid = new mongoose.Types.ObjectId(String(conversationId));
  const unreadFilter = { conversation: cid, sender: { $ne: me }, 'readBy.user': { $ne: me } };
  // Who to tell must be read before the update, or nobody is left to tell
  const senders = await Message.find(unreadFilter).distinct('sender');
  const now = new Date();
  const result = await Message.updateMany(unreadFilter, { $push: { readBy: { user: me, readAt: now } }, $set: { status: 'read' } });
  await Conversation.updateOne({ _id: cid, 'participants.user': me }, { $set: { 'participants.$.unreadCount': 0, 'participants.$.lastReadAt': now } });
  senders.forEach((s) => io.to(String(s)).emit('conversation:read', { conversationId: String(cid), readBy: userId, readAt: now }));
  io.to(userId).emit('conversation:marked_read', { conversationId: String(cid), updatedCount: result.modifiedCount });
  return result.modifiedCount;
}

function registerMessagingHandlers(io) {
  io.on('connection', (socket) => {
    const refuse = (message = 'Not authorized') => socket.emit('error', { message });
    /** Relay an event to the others in a conversation, only from a participant. */
    const relay = (event, shape) => async (data = {}) => {
      try {
        const conversation = await requireParticipant(socket, data.conversationId);
        if (!conversation) return;
        socket.to(room(conversation._id)).emit(event, { ...shape(data), conversationId: String(conversation._id), userId: socket.userId });
      } catch (error) {
        console.error(`Error handling ${event}:`, error.message);
      }
    };

    socket.on('message:delivered', async (payload) => {
      const { messageId } = payload || {};
      try {
        const found = await messageFor(socket, messageId);
        if (!found) return refuse();
        const { message } = found;
        if (message.status === 'sent' && String(message.sender) !== socket.userId) {
          await Message.updateOne({ _id: message._id, status: 'sent' }, { $set: { status: 'delivered' } });
          io.to(String(message.sender)).emit('message:delivered', { messageId: String(message._id), conversationId: String(message.conversation), deliveredAt: new Date() });
        }
      } catch (error) {
        refuse('Failed to update delivery status');
      }
      return undefined;
    });

    socket.on('message:read', async (payload) => {
      const { messageId } = payload || {};
      try {
        const found = await messageFor(socket, messageId);
        if (!found) return refuse();
        const { message } = found;
        const me = new mongoose.Types.ObjectId(socket.userId);
        const readAt = new Date();
        const done = await Message.updateOne(
          { _id: message._id, sender: { $ne: me }, 'readBy.user': { $ne: me } },
          { $push: { readBy: { user: me, readAt } }, $set: { status: 'read' } }
        );
        if (done.modifiedCount) {
          io.to(String(message.sender)).emit('message:read', { messageId: String(message._id), conversationId: String(message.conversation), readAt, readBy: socket.userId });
        }
      } catch (error) {
        refuse('Failed to update read status');
      }
      return undefined;
    });

    socket.on('conversation:mark_read', async (payload) => {
      const { conversationId } = payload || {};
      try {
        const conversation = await requireParticipant(socket, conversationId);
        if (!conversation) return refuse('Not a participant');
        await markConversationRead(io, socket.userId, conversation._id);
      } catch (error) {
        refuse('Failed to mark conversation as read');
      }
      return undefined;
    });

    socket.on('typing:start', async (payload) => {
      const { conversationId } = payload || {};
      try {
        const conversation = await requireParticipant(socket, conversationId);
        if (!conversation) return;
        const u = socket.user || {};
        socket.to(room(conversation._id)).emit('typing:start', { conversationId: String(conversation._id), userId: socket.userId, userName: `${u.firstName || ''} ${u.lastName || ''}`.trim() });
      } catch (error) {
        console.error('Error handling typing:start:', error.message);
      }
    });
    socket.on('typing:stop', relay('typing:stop', () => ({})));
    socket.on('presence:update', relay('presence:update', (d) => ({ status: PRESENCE.includes(d.status) ? d.status : 'online', timestamp: new Date() })));
    socket.on('voice:upload_start', relay('voice:upload_start', (d) => ({ duration: Number.isFinite(d.duration) ? Math.min(Math.max(d.duration, 0), 600) : undefined })));
    socket.on('voice:upload_complete', relay('voice:upload_complete', (d) => ({ messageId: valid(String(d.messageId || '')) ? d.messageId : undefined })));

    socket.on('message:react', async (payload) => {
      const { messageId, emoji } = payload || {};
      try {
        if (typeof emoji !== 'string' || emoji.length === 0 || emoji.length > 16) return refuse('Choose a reaction');
        const found = await messageFor(socket, messageId);
        if (!found) return refuse();
        const { message } = found;
        const mine = (r) => String(r.user) === socket.userId;
        const same = message.reactions.find((r) => mine(r) && r.emoji === emoji);
        message.reactions = message.reactions.filter((r) => !mine(r));
        if (!same) message.reactions.push({ user: socket.userId, emoji, createdAt: new Date() });
        await message.save();
        io.to(room(message.conversation)).emit('message:reaction', { messageId: String(message._id), reactions: message.reactions, userId: socket.userId, emoji });
      } catch (error) {
        refuse('Failed to add reaction');
      }
      return undefined;
    });

    // Deleting happens through the API, which tells everyone. This only repeats a deletion that really happened.
    socket.on('message:deleted', async (payload) => {
      const { messageId } = payload || {};
      try {
        const found = await messageFor(socket, messageId);
        if (!found) return refuse();
        const { message } = found;
        if (!message.isDeleted || String(message.sender) !== socket.userId) return refuse();
        socket.to(room(message.conversation)).emit('message:deleted', { messageId: String(message._id), conversationId: String(message.conversation), deletedBy: socket.userId });
      } catch (error) {
        console.error('Error handling message:deleted:', error.message);
      }
      return undefined;
    });

    socket.on('message:edited', async (payload) => {
      const { messageId, newText } = payload || {};
      try {
        const found = await messageFor(socket, messageId);
        if (!found || String(found.message.sender) !== socket.userId) return refuse();
        if (typeof newText !== 'string' || !newText.trim() || newText.length > 5000) return refuse('Write the new text');
        const { message } = found;
        await message.edit(newText);
        io.to(room(message.conversation)).emit('message:edited', { messageId: String(message._id), conversationId: String(message.conversation), text: message.text, isEdited: true, editedAt: message.editedAt });
      } catch (error) {
        refuse('Failed to edit message');
      }
      return undefined;
    });
  });
}

module.exports = { registerMessagingHandlers, markConversationRead };
