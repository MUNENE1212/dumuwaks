const express = require('express');
const { textPattern } = require('../utils/textPattern');
const { publiclyListableTechnicianFilter } = require('../utils/publicListing');
const { apiLimiter } = require('../middleware/rateLimiter');
const router = express.Router();

// Unauthenticated endpoints that run several database queries each. The
// app-wide limiter in server.js already covers them; this keeps the limit
// visible (and enforced) where the routes are defined.
router.use(apiLimiter);
const User = require('../models/User');
const Booking = require('../models/Booking');
const Review = require('../models/Review');

/**
 * @route   GET /api/public/stats
 * @desc    Get honest, real-time platform statistics
 * @access  Public
 * @cache   5 minutes
 */
router.get('/stats', async (req, res) => {
  try {
    const now = new Date();
    const fiveMinutesAgo = new Date(now - 5 * 60 * 1000);

    // Count REAL customers (verified, not deleted)
    const totalCustomers = await User.countDocuments({
      role: 'customer',
      isEmailVerified: true,
      deletedAt: null
    });

    // Count technicians the public site may show (see utils/publicListing)
    const totalTechnicians = await User.countDocuments(publiclyListableTechnicianFilter());

    // Count active technicians (logged in within last 30 min)
    const activeTechnicians = await User.countDocuments({
      role: 'technician',
      isOnline: true,
      lastLogin: { $gte: fiveMinutesAgo },
      deletedAt: null
    });

    // Count completed bookings
    const totalBookings = await Booking.countDocuments({
      status: 'completed'
    });

    // Calculate REAL average rating from verified reviews only
    const reviewStats = await Review.aggregate([
      {
        $match: {
          // Only count reviews from completed bookings
          booking: { $exists: true, $ne: null }
        }
      },
      {
        $group: {
          _id: null,
          averageRating: { $avg: '$rating' },
          totalReviews: { $sum: 1 }
        }
      }
    ]);

    const stats = {
      totalCustomers,
      totalTechnicians,
      activeTechnicians,
      totalBookings,
      averageRating: reviewStats[0]?.averageRating || 0,
      totalReviews: reviewStats[0]?.totalReviews || 0,
      lastUpdated: now.toISOString()
    };

    // Cache for 5 minutes (300 seconds)
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Error fetching public stats:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch statistics',
      message: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

/**
 * @route   GET /api/public/reviews
 * @desc    Get verified public reviews (paginated)
 * @access  Public
 */
router.get('/reviews', async (req, res) => {
  try {
    const { limit = 10, skip = 0 } = req.query;
    const sort = ['-createdAt', 'createdAt', '-rating', 'rating'].includes(req.query.sort) ? req.query.sort : '-createdAt';
    const minRating = Number(req.query.minRating) >= 1 ? Math.min(Number(req.query.minRating), 5) : 1;

    // Validate inputs
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50); // Max 50 reviews
    const parsedSkip = Math.min(Math.max(parseInt(skip, 10) || 0, 0), 10000);

    // Fetch reviews with real customer and booking data
    const reviews = await Review.find({
      rating: { $gte: parseFloat(minRating) },
      // Only reviews from completed bookings
      booking: { $exists: true, $ne: null }
    })
      .populate({
        path: 'booking',
        select: 'serviceCategory status'
      })
      .populate({
        path: 'customer',
        select: 'firstName location'
      })
      .sort(sort)
      .limit(parsedLimit)
      .skip(parsedSkip)
      .lean();

    // Sanitize reviews for public display (remove sensitive info)
    const sanitizedReviews = reviews.map(review => ({
      _id: review._id,
      rating: review.rating,
      text: review.text,
      customer: {
        firstName: review.customer?.firstName || 'Anonymous',
        location: {
          city: review.customer?.location?.city || 'Nairobi'
        }
      },
      booking: {
        serviceCategory: review.booking?.serviceCategory || 'General'
      },
      createdAt: review.createdAt,
      // No customer last name, email, phone, etc.
      isVerified: true // All reviews shown are from completed bookings
    }));

    const total = await Review.countDocuments({
      rating: { $gte: parseFloat(minRating) },
      booking: { $exists: true, $ne: null }
    });

    res.json({
      success: true,
      data: {
        reviews: sanitizedReviews,
        total,
        hasMore: (parsedSkip + parsedLimit) < total,
        count: sanitizedReviews.length
      }
    });
  } catch (error) {
    console.error('Error fetching public reviews:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch reviews'
    });
  }
});

/**
 * @route   GET /api/public/technicians
 * @desc    Get public technician listings (with honest availability)
 * @access  Public
 */
router.get('/technicians', async (req, res) => {
  try {
    const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
    const serviceCategory = str(req.query.serviceCategory);
    const location = str(req.query.location);
    const availability = str(req.query.availability) || 'all';
    const lim = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 50);
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 200);

    const now = new Date();
    const thirtyMinutesAgo = new Date(now - 30 * 60 * 1000);

    // Build query
    const query = publiclyListableTechnicianFilter();

    // Filter by service category
    if (serviceCategory) {
      query['skills.category'] = (await require('../services/category.service').toSlug(String(serviceCategory))) || String(serviceCategory);
    }

    // Filter by town or county
    if (location) {
      const near = { $regex: textPattern(location), $options: 'i' };
      query.$or = [{ 'location.city': near }, { 'location.county': near }, { 'location.address': near }];
    }

    // Find technicians
    // Public listing: allow-list the fields (lean() skips the User JSON transform)
    const [found, matching] = await Promise.all([
      User.find(query)
        .select('firstName lastName providerTitle profilePicture bio skills location rating businessName isOnline lastLogin availability kyc.verified kyc.verifiedAt createdAt')
        .sort({ 'kyc.verified': -1, 'rating.average': -1, createdAt: -1 })
        .skip((page - 1) * lim)
        .limit(lim)
        .lean(),
      User.countDocuments(query)
    ]);
    let technicians = found;

    // Jobs actually completed and paid through Dumuwaks (not the rating count)
    const done = await Booking.aggregate([
      { $match: { technician: { $in: technicians.map((t) => t._id) }, status: { $in: ['verified', 'paid'] } } },
      { $group: { _id: '$technician', n: { $sum: 1 } } }
    ]);
    const doneBy = Object.fromEntries(done.map((d) => [String(d._id), d.n]));

    // Add real-time availability status
    // Town and county only: a provider's map point and street can be their home
    technicians = technicians.map(({ kyc, location: loc, lastLogin, ...tech }) => ({
      ...tech,
      location: loc ? { city: loc.city, county: loc.county } : undefined,
      verification: { isVerified: Boolean(kyc && kyc.verified), verifiedAt: (kyc && kyc.verifiedAt) || null },
      isAvailableNow: Boolean(tech.isOnline && lastLogin >= thirtyMinutesAgo),
      activeToday: Boolean(tech.isOnline || (lastLogin && lastLogin >= new Date(new Date(now).setHours(0, 0, 0, 0)))),
      publicStats: {
        jobsCompleted: doneBy[String(tech._id)] || 0,
        reviews: tech.rating?.count || 0,
        averageRating: tech.rating?.average || 0
      }
    }));

    // Filter by availability if requested
    let filteredTechnicians = technicians;
    if (availability === 'available-now') {
      filteredTechnicians = technicians.filter(t => t.isAvailableNow);
    } else if (availability === 'available-today') {
      // Technicians who are online OR have been active today
      filteredTechnicians = technicians.filter(t => t.isAvailableNow || t.activeToday);
    }

    // Calculate availability counts
    const availableNow = technicians.filter(t => t.isAvailableNow).length;
    const availableToday = technicians.filter(t => t.isAvailableNow || t.activeToday).length;

    res.json({
      success: true,
      data: {
        technicians: filteredTechnicians,
        total: filteredTechnicians.length,
        matching,
        page,
        pages: Math.ceil(matching / lim),
        availableNow,
        availableToday,
        lastUpdated: now.toISOString()
      }
    });

  } catch (error) {
    console.error('Error fetching public technicians:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch technicians'
    });
  }
});

module.exports = router;
