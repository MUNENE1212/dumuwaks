const express = require('express');
const { body, param } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const ctrl = require('../controllers/category.controller');

const router = express.Router();
router.use(protect, authorize('admin'));

const name = () => body('displayName').isString().trim().isLength({ min: 2, max: 60 }).withMessage('Use 2 to 60 characters for the name');
const fields = [
  body('description').optional().isString().trim().isLength({ min: 1, max: 500 }).withMessage('Use up to 500 characters for the description'),
  body('isActive').optional().isBoolean({ strict: true }),
  body('showOnHomepage').optional().isBoolean({ strict: true }),
  body('sortOrder').optional().isInt({ min: 0, max: 9999 }).toInt(),
];

/**
 * @swagger
 * /api/v1/admin/categories:
 *   get: { summary: "Every category, hidden and suggested included (admin)", tags: [Categories], responses: { 200: { description: OK } } }
 *   post: { summary: Add a category (admin), tags: [Categories], responses: { 201: { description: Added }, 409: { description: Already exists } } }
 * /api/v1/admin/categories/{id}:
 *   patch: { summary: "Rename, describe, order, show or hide (admin)", tags: [Categories], responses: { 200: { description: Saved } } }
 */
router.get('/', ctrl.adminList);
router.post('/', [name(), ...fields, validate], ctrl.adminCreate);
router.patch('/:id', [param('id').isMongoId(), name().optional(), ...fields, validate], ctrl.adminUpdate);

module.exports = router;
