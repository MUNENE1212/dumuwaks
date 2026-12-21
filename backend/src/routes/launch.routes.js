const express = require('express');
const { protect, authorize } = require('../middleware/auth');
const launch = require('../services/launch.service');

/** Mounted on /api/v1/admin before the admin-only routes: support uses these too. */
const router = express.Router();
const staff = [protect, authorize('support', 'admin')];
const run = (message, fn) => async (req, res) => {
  try {
    res.json({ success: true, message, data: await fn() });
  } catch (e) {
    console.error(`[launch] ${e.name}`);
    res.status(500).json({ success: false, message: 'Could not load that. Please try again.' });
  }
};

/**
 * @swagger
 * /api/v1/admin/launch-readiness:
 *   get: { summary: "Counts: technicians, with a skill, with an area, ID checked, and checked within 25 km of Ruiru (support, admin)", tags: [Launch], responses: { 200: { description: OK } } }
 * /api/v1/admin/launch-list:
 *   get: { summary: "Every technician, what is missing and their number to call (support, admin)", tags: [Launch], responses: { 200: { description: OK } } }
 */
router.get('/launch-readiness', staff, run('Launch readiness', launch.readiness));
router.get('/launch-list', staff, run('Launch list', launch.list));

module.exports = router;
