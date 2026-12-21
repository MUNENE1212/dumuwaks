const express = require('express');
const { body } = require('express-validator');
const {
  createConversation,
  getConversations,
  getConversation,
  updateSettings,
  addParticipant,
  removeParticipant
} = require('../controllers/conversation.controller');
const { protect } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const { createRateLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

// 10 new conversations an hour per person
const startLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `conv-${req.user._id}`,
  message: 'You have started many conversations this hour. Wait a while and try again.',
});

router.get('/', protect, getConversations);

router.post(
  '/',
  protect,
  startLimit,
  [
    body('type')
      .isIn(['direct', 'group', 'booking', 'support'])
      .withMessage('Valid conversation type is required'),
    body('participants').isArray({ min: 1 }).withMessage('At least one participant is required'),
    validate
  ],
  createConversation
);

router.get('/:id', protect, getConversation);

router.put('/:id/settings', protect, updateSettings);

router.post(
  '/:id/participants',
  protect,
  [
    body('userId').isMongoId().withMessage('Valid user ID is required'),
    validate
  ],
  addParticipant
);

router.delete('/:id/participants/:userId', protect, removeParticipant);

module.exports = router;
