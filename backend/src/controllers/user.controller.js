const User = require('../models/User');
const { textPattern } = require('../utils/textPattern');
const { isStaff, PUBLIC_ROLES } = require('../services/staff.service');
const Booking = require('../models/Booking');
const Review = require('../models/Review');
const Post = require('../models/Post');
const mediaService = require('../services/media.service');
const { readTitle, ContactPrefsError } = require('../services/contactPrefs');

/**
 * What anyone may see of a person: the public card. Email, phone number,
 * settings, account state and a customer's whereabouts are not on it. A
 * customer reaches a technician through the booking, which releases contact
 * details by its own rules.
 */
const PUBLIC_FIELDS = [
  'firstName', 'lastName', 'providerTitle', 'profilePicture', 'bio', 'role', 'rating', 'skills', 'businessName',
  'yearsOfExperience', 'hourlyRate', 'serviceRadius', 'availability', 'workGalleryImages', 'portfolio',
  'followersCount', 'followingCount', 'postsCount', 'isOnline', 'createdAt',
  'kyc.verified', 'kyc.verifiedAt', 'location', 'status', 'deletedAt'
].join(' ');
const STAFF_ROLES = ['admin', 'support'];
const isStaffViewer = (viewer) => Boolean(viewer) && STAFF_ROLES.includes(viewer.role);
/** The person themselves and staff see the whole record the model lets out. */
const seesAll = (viewer, id) => isStaffViewer(viewer) || (Boolean(viewer) && String(viewer._id) === String(id));

/** The public card as JSON. Only a technician's working area is public. */
function publicCard(doc) {
  const out = doc.toJSON();
  delete out.status;
  delete out.deletedAt;
  // Town and county only, for everyone: a map point or street can be a home.
  out.location = out.location ? { city: out.location.city, county: out.location.county } : undefined;
  return out;
}

const SORTS = new Set(['createdAt', '-createdAt', 'rating.average', '-rating.average']);
const intIn = (v, min, max, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : dflt;
};
const str = (v) => (typeof v === 'string' ? v : undefined);

/**
 * @desc    List people
 * @route   GET /api/v1/users
 * @access  Public: active technicians, public card only. Staff: everyone, whole record.
 */
exports.getUsers = async (req, res) => {
  try {
    const staff = isStaffViewer(req.user);
    const role = str(req.query.role);
    const status = str(req.query.status);
    const search = str(req.query.search);
    const skills = str(req.query.skills);
    const { minRating, lat, lng } = req.query;
    const radius = Number(req.query.radius) > 0 ? Math.min(Number(req.query.radius), 200) : 10; // km
    const page = intIn(req.query.page, 1, 1000, 1);
    const limit = intIn(req.query.limit, 1, staff ? 100 : 50, 20);
    const sort = SORTS.has(req.query.sort) ? req.query.sort : '-createdAt';

    const query = {};

    if (staff) {
      if (role) query.role = role;
      query.status = status || 'active';
    } else {
      // The public directory is of people offering work, and only active ones
      query.role = 'technician';
      query.status = 'active';
      query.deletedAt = null;
    }

    if (minRating) {
      query['rating.average'] = { $gte: parseFloat(minRating) };
    }

    if (skills) {
      const skillsArray = skills.split(',').map(s => s.trim()).slice(0, 20);
      query['skills.name'] = { $in: skillsArray };
    }

    // Text search
    if (search) {
      query.$text = { $search: search.slice(0, 100) };
    }

    // Geospatial search
    if (lat && lng) {
      query['location.coordinates'] = {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(lng), parseFloat(lat)]
          },
          $maxDistance: radius * 1000 // Convert km to meters
        }
      };
    }

    const skip = (page - 1) * limit;

    const found = await User.find(query)
      .select(staff ? '-password -twoFactorAuth -loginHistory' : PUBLIC_FIELDS)
      .sort(sort)
      .skip(skip)
      .limit(limit);

    const total = await User.countDocuments(query);

    res.status(200).json({
      success: true,
      count: found.length,
      total,
      page,
      pages: Math.ceil(total / limit),
      users: staff ? found : found.map(publicCard)
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching users',
    });
  }
};

/**
 * @desc    Get nearby technicians
 * @route   GET /api/v1/users/nearby-technicians
 * @access  Public
 */
exports.getNearbyTechnicians = async (req, res) => {
  try {
    const { lat, lng, radius = 10, skills, minRating } = req.query;

    if (!lat || !lng) {
      return res.status(400).json({
        success: false,
        message: 'Please provide latitude and longitude'
      });
    }

    const query = {
      role: 'technician',
      status: 'active',
      'availability.isAvailable': true,
      'location.coordinates': {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(lng), parseFloat(lat)]
          },
          $maxDistance: parseFloat(radius) * 1000
        }
      }
    };

    if (skills) {
      const skillsArray = skills.split(',').map(s => s.trim());
      query['skills.name'] = { $in: skillsArray };
    }

    if (minRating) {
      query['rating.average'] = { $gte: parseFloat(minRating) };
    }

    const technicians = await User.find(query)
      .select('firstName lastName profilePicture rating skills location businessName kyc.verified kyc.verifiedAt')
      .limit(20);

    res.status(200).json({
      success: true,
      count: technicians.length,
      technicians
    });
  } catch (error) {
    console.error('Get nearby technicians error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching nearby technicians'
    });
  }
};

/**
 * @desc    Get single user
 * @route   GET /api/v1/users/:id
 * @access  Public
 */
exports.getUser = async (req, res) => {
  try {
    const full = seesAll(req.user, req.params.id);
    const user = await User.findById(req.params.id)
      .select(full ? '-password -twoFactorAuth -loginHistory' : PUBLIC_FIELDS);

    // A suspended, banned or deleted account has no public page
    if (!user || (!full && (user.status !== 'active' || user.deletedAt))) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Get additional stats for technicians
    if (user.role === 'technician') {
      const [completedBookings, reviewStats] = await Promise.all([
        Booking.countDocuments({
          technician: user._id,
          status: 'completed'
        }),
        Review.aggregate([
          { $match: { reviewee: user._id } },
          {
            $group: {
              _id: null,
              avgRating: { $avg: '$rating.overall' },
              totalReviews: { $sum: 1 }
            }
          }
        ])
      ]);

      user._doc.stats = {
        completedBookings,
        reviews: reviewStats[0] || { avgRating: 0, totalReviews: 0 }
      };
    }

    const stats = user._doc.stats;
    const out = full ? user : publicCard(user);
    if (!full && stats) out.stats = stats;

    res.status(200).json({
      success: true,
      user: out
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching user'
    });
  }
};

/**
 * @desc    Update user profile
 * @route   PUT /api/v1/users/:id
 * @access  Private (own profile) / Admin
 */
exports.updateUser = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this profile'
      });
    }

    // Log the incoming data for debugging

    // Find the user first
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    if (isStaff(user) && String(user._id) !== String(req.user._id)) {
      return res.status(403).json({ success: false, code: 'USE_STAFF', message: 'This is a staff account. Change it on the Staff page.' });
    }

    // The badge says this name was checked against an ID, so the name is fixed
    const renames = ['firstName', 'lastName'].some((f) => req.body[f] !== undefined && String(req.body[f]).trim() !== user[f]);
    if (renames && user.kyc?.verified && req.user.role !== 'admin') {
      return res.status(409).json({ success: false, code: 'NAME_CHECKED', message: 'We checked your name against your ID. Message us to change it.' });
    }

    // Simple fields
    const simpleFields = [
      'firstName',
      'lastName',
      'bio',
      'profilePicture',
      'phoneNumber',
      'businessName',
      'preferences',
      'emergencyContact',
      'socialLinks'
    ];

    // Update simple fields
    simpleFields.forEach(field => {
      if (req.body[field] !== undefined) {
        user[field] = req.body[field];
      }
    });

    // What a provider is called: technician, fundi, service provider, pro, or their own word
    if (req.body.providerTitle !== undefined && user.role === 'technician') {
      try {
        const title = readTitle(req.body.providerTitle);
        user.providerTitle = title || undefined;
      } catch (e) {
        if (e instanceof ContactPrefsError) return res.status(400).json({ success: false, code: e.code, message: e.message });
        throw e;
      }
    }

    // Handle location update (nested object)
    if (req.body.location) {
      user.location = {
        type: 'Point',
        coordinates: req.body.location.coordinates || user.location?.coordinates || [0, 0],
        address: req.body.location.address || user.location?.address || '',
        city: req.body.location.city || user.location?.city || '',
        county: req.body.location.county || user.location?.county || '',
        country: req.body.location.country || user.location?.country || 'Kenya'
      };
      user.markModified('location');
    }

    // Handle skills update (array of objects)
    if (req.body.skills !== undefined) {
      if (!Array.isArray(req.body.skills) || req.body.skills.length > 30) {
        return res.status(400).json({ success: false, message: 'List up to 30 kinds of work' });
      }
      // Only DumuWaks marks a skill checked: keep what we recorded, never what was sent
      const before = user.skills || [];
      user.skills = req.body.skills.map(({ name, category, yearsOfExperience } = {}) => {
        const had = before.find((s) => s.category === category && s.name === name);
        return { name, category, yearsOfExperience, verified: Boolean(had?.verified), verificationDocuments: had?.verificationDocuments };
      });
      user.markModified('skills');
    }

    // Handle availability update (nested object)
    if (req.body.availability !== undefined) {
      user.availability = req.body.availability;
      user.markModified('availability');
    }

    // Admins may move the public between public roles. Staff roles and staff
    // accounts change only through /admin/staff (2FA code and audit row).
    if (req.user.role === 'admin' && !isStaff(user)) {
      if (req.body.role && !PUBLIC_ROLES.includes(req.body.role)) {
        return res.status(403).json({ success: false, code: 'USE_STAFF', message: 'Staff roles are given on the Staff page.' });
      }
      if (req.body.role) user.role = req.body.role;
      if (req.body.status) user.status = req.body.status;
    }

    // Save the user
    await user.save({ validateModifiedOnly: true });

    // Return user without sensitive data
    const updatedUser = await User.findById(req.params.id).select('-password -twoFactorAuth');

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: updatedUser
    });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating user profile',
    });
  }
};

/**
 * @desc    Delete user account
 * @route   DELETE /api/v1/users/:id
 * @access  Private (own profile) / Admin
 */
exports.deleteUser = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this account'
      });
    }

    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Includes your own: otherwise the last admin could close the platform's only way in.
    if (isStaff(user)) {
      return res.status(403).json({ success: false, code: 'USE_STAFF', message: 'Staff accounts are closed on the Staff page, by another admin.' });
    }

    // Soft delete
    user.status = 'deactivated';
    user.deletedAt = new Date();
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Account deleted successfully'
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting account'
    });
  }
};

/**
 * @desc    Follow/Unfollow user
 * @route   POST /api/v1/users/:id/follow
 * @access  Private
 */
exports.toggleFollow = async (req, res) => {
  try {
    const targetUserId = req.params.id;
    const currentUserId = req.user.id;

    if (targetUserId === currentUserId) {
      return res.status(400).json({
        success: false,
        message: 'You cannot follow yourself'
      });
    }

    const [targetUser, currentUser] = await Promise.all([
      User.findById(targetUserId),
      User.findById(currentUserId)
    ]);

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Check if already following
    const isFollowing = currentUser.following.includes(targetUserId);

    if (isFollowing) {
      // Unfollow
      currentUser.following = currentUser.following.filter(
        id => id.toString() !== targetUserId
      );
      targetUser.followers = targetUser.followers.filter(
        id => id.toString() !== currentUserId
      );

      // Update counts
      currentUser.followingCount = currentUser.following.length;
      targetUser.followersCount = targetUser.followers.length;

      await Promise.all([currentUser.save(), targetUser.save()]);

      return res.status(200).json({
        success: true,
        message: 'Unfollowed successfully',
        isFollowing: false,
        followersCount: targetUser.followersCount
      });
    } else {
      // Follow
      currentUser.following.push(targetUserId);
      targetUser.followers.push(currentUserId);

      // Update counts
      currentUser.followingCount = currentUser.following.length;
      targetUser.followersCount = targetUser.followers.length;

      await Promise.all([currentUser.save(), targetUser.save()]);

      // Notify target user of new follower
      try {
        const notificationService = require('../services/notification.service');
        const { emitToUser } = require('../config/socket');
        await notificationService.createNotification(targetUserId, {
          type: 'new_follower',
          title: 'New Follower',
          body: `${currentUser.firstName} ${currentUser.lastName} started following you`,
          category: 'social',
          sender: currentUserId,
          priority: 'low'
        });
        emitToUser(targetUserId, 'notification', { type: 'new_follower', userId: currentUserId });
      } catch (notifError) {
        console.error('Follow notification error:', notifError);
      }

      return res.status(200).json({
        success: true,
        message: 'Followed successfully',
        isFollowing: true,
        followersCount: targetUser.followersCount
      });
    }
  } catch (error) {
    console.error('Toggle follow error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating follow status'
    });
  }
};

/**
 * @desc    Get user's followers
 * @route   GET /api/v1/users/:id/followers
 * @access  Public
 */
exports.getFollowers = async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .populate('followers', 'firstName lastName profilePicture role rating');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.status(200).json({
      success: true,
      count: user.followers.length,
      followers: user.followers
    });
  } catch (error) {
    console.error('Get followers error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching followers'
    });
  }
};

/**
 * @desc    Get user's following
 * @route   GET /api/v1/users/:id/following
 * @access  Public
 */
exports.getFollowing = async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .populate('following', 'firstName lastName profilePicture role rating');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.status(200).json({
      success: true,
      count: user.following.length,
      following: user.following
    });
  } catch (error) {
    console.error('Get following error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching following'
    });
  }
};

/**
 * @desc    Upload profile picture (Legacy - use /upload/profile-picture instead)
 * @route   POST /api/v1/users/:id/profile-picture
 * @access  Private
 */
exports.uploadProfilePicture = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please upload an image'
      });
    }

    // Upload to Cloudinary (legacy)
    const result = await mediaService.uploadProfilePicture(req.file);

    // Update user profile picture
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { profilePicture: result.url },
      { returnDocument: 'after' }
    ).select('-password -twoFactorAuth');

    res.status(200).json({
      success: true,
      message: 'Profile picture uploaded successfully',
      profilePicture: user.profilePicture,
      publicId: result.publicId
    });
  } catch (error) {
    console.error('Upload profile picture error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error uploading profile picture'
    });
  }
};

/**
 * @desc    Get user's portfolio (for technicians)
 * @route   GET /api/v1/users/:id/portfolio
 * @access  Public
 */
exports.getPortfolio = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (user.role !== 'technician') {
      return res.status(400).json({
        success: false,
        message: 'User is not a technician'
      });
    }

    // Get portfolio posts
    const portfolioPosts = await Post.find({
      author: user._id,
      type: 'portfolio',
      status: 'published'
    }).sort('-createdAt');

    res.status(200).json({
      success: true,
      portfolio: user.portfolio || [],
      posts: portfolioPosts
    });
  } catch (error) {
    console.error('Get portfolio error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching portfolio'
    });
  }
};

/**
 * @desc    Update user availability (for technicians)
 * @route   PUT /api/v1/users/:id/availability
 * @access  Private (technician)
 */
exports.updateAvailability = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (user.role !== 'technician') {
      return res.status(400).json({
        success: false,
        message: 'Only technicians can set availability'
      });
    }

    const { isAvailable, schedule } = req.body;

    // Initialize availability object if it doesn't exist
    if (!user.availability) {
      user.availability = {
        isAvailable: false,
        schedule: []
      };
    }

    // Handle simple boolean availability toggle
    if (isAvailable !== undefined) {
      // For simple toggle, store as object with isAvailable flag
      user.availability = {
        isAvailable: isAvailable,
        schedule: user.availability.schedule || []
      };
    }

    // Handle schedule updates
    if (schedule) {
      if (!user.availability || typeof user.availability === 'boolean') {
        user.availability = {
          isAvailable: user.availability || false,
          schedule: schedule
        };
      } else {
        user.availability.schedule = schedule;
      }
    }

    // Mark as modified for nested objects
    user.markModified('availability');
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Availability updated successfully',
      availability: user.availability
    });
  } catch (error) {
    console.error('Update availability error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating availability',
    });
  }
};

/**
 * @desc    Add FCM token for push notifications
 * @route   POST /api/v1/users/:id/fcm-token
 * @access  Private
 */
exports.addFCMToken = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const { token, device, platform } = req.body;

    if (!token || !platform) {
      return res.status(400).json({
        success: false,
        message: 'Please provide token and platform'
      });
    }

    const user = await User.findById(req.params.id);

    // Remove existing token if it exists
    user.fcmTokens = user.fcmTokens.filter(t => t.token !== token);

    // Add new token
    user.fcmTokens.push({
      token,
      device,
      platform,
      addedAt: new Date()
    });

    await user.save();

    res.status(200).json({
      success: true,
      message: 'FCM token added successfully'
    });
  } catch (error) {
    console.error('Add FCM token error:', error);
    res.status(500).json({
      success: false,
      message: 'Error adding FCM token'
    });
  }
};

/**
 * @desc    Remove FCM token
 * @route   DELETE /api/v1/users/:id/fcm-token
 * @access  Private
 */
exports.removeFCMToken = async (req, res) => {
  try {
    // Check authorization
    if (req.user.id !== req.params.id) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const { token } = req.body;

    const user = await User.findById(req.params.id);

    user.fcmTokens = user.fcmTokens.filter(t => t.token !== token);

    await user.save();

    res.status(200).json({
      success: true,
      message: 'FCM token removed successfully'
    });
  } catch (error) {
    console.error('Remove FCM token error:', error);
    res.status(500).json({
      success: false,
      message: 'Error removing FCM token'
    });
  }
};

/**
 * @desc    Search users for @mention autocomplete
 * @route   GET /api/v1/users/search/mentions
 * @access  Private
 */
exports.searchUsersForMentions = async (req, res) => {
  try {
    const { q } = req.query;

    if (!q || q.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters'
      });
    }

    const searchQuery = q.trim();

    // Search by firstName, lastName, or username
    const users = await User.find({
      $or: [
        { firstName: { $regex: textPattern(searchQuery), $options: 'i' } },
        { lastName: { $regex: textPattern(searchQuery), $options: 'i' } },
        { username: { $regex: textPattern(searchQuery), $options: 'i' } }
      ],
      status: 'active',
      deletedAt: null
    })
    .select('_id firstName lastName username profilePicture role')
    .limit(10)
    .lean();

    // Format for autocomplete
    const formattedUsers = users.map(user => ({
      id: user._id,
      name: `${user.firstName} ${user.lastName}`,
      username: user.username || user.firstName,
      profilePicture: user.profilePicture,
      role: user.role
    }));

    res.status(200).json({
      success: true,
      count: formattedUsers.length,
      users: formattedUsers
    });
  } catch (error) {
    console.error('Search users for mentions error:', error);
    res.status(500).json({
      success: false,
      message: 'Error searching users'
    });
  }
};
