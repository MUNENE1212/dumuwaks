const Conversation = require('../models/Conversation');
const mongoose = require('mongoose');
const User = require('../models/User');
const Booking = require('../models/Booking');

const STAFF = ['support', 'admin'];
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const refuse = (res, status, message) => res.status(status).json({ success: false, message });

/**
 * Who may start a conversation: staff with anyone; anyone else only with
 * staff, or with one person they have a booking with. A booking named on
 * the conversation must be between its people.
 */
async function mayStart(user, type, others, booking) {
  if (others.some((o) => !mongoose.Types.ObjectId.isValid(String(o)))) return [400, 'Choose who to talk to.'];
  if (others.length === 0) return [400, 'Choose who to talk to.'];
  const people = await User.find({ _id: { $in: others.map(oid) } }).select('role').lean();
  if (people.length !== others.length) return [404, 'We could not find that person.'];
  if (booking) {
    if (!mongoose.Types.ObjectId.isValid(String(booking))) return [400, 'Not a valid booking.'];
    const b = await Booking.findById(oid(booking)).select('customer technician').lean();
    const party = b ? [String(b.customer), String(b.technician)] : [];
    const roles = new Map(people.map((p) => [String(p._id), p.role]));
    roles.set(String(user._id), user.role);
    const customersAndTechnicians = [...roles].filter(([, role]) => !STAFF.includes(role)).map(([id]) => id);
    if (!b || !customersAndTechnicians.every((id) => party.includes(id))) return [403, 'That booking is not between these people.'];
  }
  if (STAFF.includes(user.role)) return null;
  if (type === 'group' || others.length !== 1) return [403, 'Only our staff can start group chats.'];
  if (STAFF.includes(people[0].role)) return null;
  const me = oid(user._id);
  const them = oid(others[0]);
  const shared = await Booking.exists({ $or: [{ customer: me, technician: them }, { customer: them, technician: me }] });
  return shared ? null : [403, 'You can message someone once you have a booking together.'];
}

/** A group's admins and our staff may change who is in it. Anyone may leave. */
const mayManage = (user, conversation) =>
  STAFF.includes(user.role) || conversation.participants.some((p) => String(p.user) === String(user._id) && p.role === 'admin');


/**
 * @desc    Create a new conversation
 * @route   POST /api/v1/conversations
 * @access  Private
 */
exports.createConversation = async (req, res) => {
  try {
    const { type, participants, name, booking } = req.body;

    // Ensure current user is in participants
    const allParticipantIds = [...new Set([req.user.id, ...participants.map(String)])];
    const blocked = await mayStart(req.user, type, allParticipantIds.filter((id) => id !== req.user.id), booking);
    if (blocked) return refuse(res, ...blocked);

    // For direct messages, check if conversation already exists
    if (type === 'direct' && allParticipantIds.length === 2) {
      const existing = await Conversation.findOne({
        type: 'direct',
        'participants.user': { $all: allParticipantIds }
      }).populate('participants.user', 'firstName lastName profilePicture');

      if (existing && existing.participants.length === 2) {
        return res.status(200).json({
          success: true,
          message: 'Conversation already exists',
          conversation: existing
        });
      }
    }

    // Create conversation with participant subdocuments
    const participantDocs = allParticipantIds.map(userId => ({
      user: userId,
      role: userId === req.user.id ? 'admin' : 'member',
      joinedAt: new Date(),
      unreadCount: 0,
      isMuted: false,
      isPinned: false
    }));

    const conversation = await Conversation.create({
      type,
      participants: participantDocs,
      name,
      booking,
      createdBy: req.user.id
    });

    await conversation.populate('participants.user', 'firstName lastName profilePicture');

    res.status(201).json({
      success: true,
      message: 'Conversation created successfully',
      conversation
    });
  } catch (error) {
    console.error('Create conversation error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating conversation',
    });
  }
};

/**
 * @desc    Get all conversations for user
 * @route   GET /api/v1/conversations
 * @access  Private
 */
exports.getConversations = async (req, res) => {
  try {
    const { type, page = 1, limit = 20 } = req.query;

    const query = {
      'participants.user': req.user.id,
      'participants.leftAt': { $exists: false }
    };

    if (type) query.type = type;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const conversations = await Conversation.find(query)
      .populate('participants.user', 'firstName lastName profilePicture role')
      .populate({
        path: 'lastMessage',
        populate: {
          path: 'sender',
          select: 'firstName lastName profilePicture'
        }
      })
      .sort({ lastMessageAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const total = await Conversation.countDocuments(query);

    res.status(200).json({
      success: true,
      count: conversations.length,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      conversations
    });
  } catch (error) {
    console.error('Get conversations error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching conversations'
    });
  }
};

/**
 * @desc    Get single conversation
 * @route   GET /api/v1/conversations/:id
 * @access  Private
 */
exports.getConversation = async (req, res) => {
  try {
    const conversation = await Conversation.findById(req.params.id)
      .populate('participants.user', 'firstName lastName profilePicture role email phoneNumber')
      .populate('booking');

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found'
      });
    }

    // Check if user is participant
    const isParticipant = conversation.participants.some(
      p => p.user._id.toString() === req.user.id
    );

    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'Not a participant in this conversation'
      });
    }

    res.status(200).json({
      success: true,
      conversation
    });
  } catch (error) {
    console.error('Get conversation error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching conversation'
    });
  }
};

/**
 * @desc    Update conversation settings
 * @route   PUT /api/v1/conversations/:id/settings
 * @access  Private
 */
exports.updateSettings = async (req, res) => {
  try {
    const { isMuted, isPinned } = req.body;

    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found'
      });
    }

    const participant = conversation.participants.find(
      p => p.user.toString() === req.user.id
    );

    if (!participant) {
      return res.status(403).json({
        success: false,
        message: 'Not a participant in this conversation'
      });
    }

    if (isMuted !== undefined) participant.isMuted = isMuted;
    if (isPinned !== undefined) participant.isPinned = isPinned;

    await conversation.save();

    res.status(200).json({
      success: true,
      message: 'Settings updated successfully',
      settings: participant
    });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating settings'
    });
  }
};

/**
 * @desc    Add participant to group conversation
 * @route   POST /api/v1/conversations/:id/participants
 * @access  Private
 */
exports.addParticipant = async (req, res) => {
  try {
    const { userId } = req.body;

    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found'
      });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({
        success: false,
        message: 'Can only add participants to group conversations'
      });
    }

    if (!mayManage(req.user, conversation)) {
      return refuse(res, 403, 'Only the group’s admins or our staff can add people.');
    }

    const alreadyParticipant = conversation.participants.some(
      p => p.user.toString() === userId
    );

    if (alreadyParticipant) {
      return res.status(400).json({
        success: false,
        message: 'User is already a participant'
      });
    }

    conversation.participants.push({
      user: userId,
      role: 'member',
      joinedAt: new Date(),
      unreadCount: 0,
      isMuted: false,
      isPinned: false
    });

    await conversation.save();

    await conversation.populate('participants.user', 'firstName lastName profilePicture');

    res.status(200).json({
      success: true,
      message: 'Participant added successfully',
      conversation
    });
  } catch (error) {
    console.error('Add participant error:', error);
    res.status(500).json({
      success: false,
      message: 'Error adding participant'
    });
  }
};

/**
 * @desc    Remove participant from group conversation
 * @route   DELETE /api/v1/conversations/:id/participants/:userId
 * @access  Private
 */
exports.removeParticipant = async (req, res) => {
  try {
    const { userId } = req.params;

    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversation not found'
      });
    }

    if (conversation.type !== 'group') {
      return res.status(400).json({
        success: false,
        message: 'Can only remove participants from group conversations'
      });
    }

    const leaving = String(userId) === String(req.user.id);
    const isParticipant = conversation.participants.some((p) => String(p.user) === String(req.user.id));
    if (!(leaving && isParticipant) && !mayManage(req.user, conversation)) {
      return refuse(res, 403, 'Only the group’s admins or our staff can remove people.');
    }

    conversation.participants = conversation.participants.filter(
      p => p.user.toString() !== String(userId)
    );

    await conversation.save();
    // Out of the room on every device now, not at their next reconnect
    require('../config/socket').leaveConversationRoom(userId, conversation._id);

    res.status(200).json({
      success: true,
      message: 'Participant removed successfully'
    });
  } catch (error) {
    console.error('Remove participant error:', error);
    res.status(500).json({
      success: false,
      message: 'Error removing participant'
    });
  }
};
