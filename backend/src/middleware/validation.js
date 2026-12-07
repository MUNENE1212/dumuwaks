const { validationResult } = require('express-validator');

/**
 * Handle validation errors from express-validator
 */
exports.validate = (req, res, next) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    // Field names only, never values: enough to see WHY a request was refused.
    // The route is the server-defined PATTERN (baseUrl + route.path), never the
    // client's URL, and both parts are reduced to a safe character set so a
    // request cannot write its own lines into the log.
    const safe = (s) => String(s ?? '').replace(/[^\w/:.,-]/g, '');
    const route = safe(`${req.baseUrl || ''}${req.route?.path || ''}`);
    const fields = safe([...new Set(errors.array().map(err => err.path))].join(','));
    console.warn(`[validation] ${safe(req.method)} ${route} refused: ${fields}`);
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: errors.array().map(err => ({
        field: err.path,
        message: err.msg,
        value: err.value
      }))
    });
  }

  next();
};

/**
 * Check if user owns the resource
 */
exports.checkOwnership = (model, idParam = 'id') => {
  return async (req, res, next) => {
    try {
      const resource = await model.findById(req.params[idParam]);

      if (!resource) {
        return res.status(404).json({
          success: false,
          message: 'Resource not found'
        });
      }

      // Check if user is owner or admin
      const isOwner = resource.user?.toString() === req.user.id ||
                     resource.customer?.toString() === req.user.id ||
                     resource.author?.toString() === req.user.id;

      if (!isOwner && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to modify this resource'
        });
      }

      req.resource = resource;
      next();
    } catch (error) {
      console.error('Ownership check error:', error);
      res.status(500).json({
        success: false,
        message: 'Error checking resource ownership'
      });
    }
  };
};
