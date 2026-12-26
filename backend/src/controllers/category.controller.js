const ServiceCategory = require('../models/ServiceCategory');
const User = require('../models/User');
const AdminAudit = require('../models/AdminAudit');
const Booking = require('../models/Booking');
const PricingConfig = require('../models/PricingConfig');
const { publiclyListableTechnicianFilter } = require('../utils/publicListing');
const categories = require('../services/category.service');

const oops = (res, e, what) => {
  if (e.name === 'ValidationError') return res.status(400).json({ success: false, message: Object.values(e.errors)[0]?.message || 'Check the details.' });
  if (e.code === 11000) return res.status(409).json({ success: false, code: 'EXISTS', message: 'There is already a category with that name.' });
  console.error(`[categories] ${what}: ${e.name}`);
  return res.status(500).json({ success: false, message: 'That did not work. Please try again.' });
};

/** POST /services/categories/suggest (technician): offer a kind of work that is not listed. */
exports.suggest = async (req, res) => {
  try {
    const waiting = await ServiceCategory.countDocuments({ suggestedBy: req.user._id, isActive: false });
    if (waiting >= 5) return res.status(429).json({ success: false, code: 'TOO_MANY', message: 'You already have 5 waiting to be looked at. We will get to them.' });
    const out = await categories.add({ name: req.body.name, suggestedBy: req.user._id });
    if (!out) return res.status(400).json({ success: false, message: 'Use letters or numbers in the name.' });
    return res.status(out.existed ? 200 : 201).json({
      success: true,
      message: out.existed ? 'That is already on DumuWaks.' : 'Added to your work. It joins the public list once our team has looked at it.',
      data: { slug: out.category.slug, displayName: categories.label(out.category), isActive: out.category.isActive !== false },
    });
  } catch (e) {
    return oops(res, e, 'suggest');
  }
};

/**
 * GET /services/categories/:category/technicians (slug or id): who can be
 * booked for it, best rated first. The price is where it starts; the
 * technician can offer another before the customer pays.
 */
exports.technicians = async (req, res) => {
  try {
    const slug = await categories.toSlug(req.params.category);
    if (!slug) return res.status(404).json({ success: false, message: 'No such category.' });
    const [people, config] = await Promise.all([
      User.find({ ...publiclyListableTechnicianFilter(), status: 'active', 'skills.category': slug })
        .select('firstName lastName profilePicture rating skills location.coordinates location.city availability hourlyRate kyc.verified kyc.verifiedAt')
        .sort({ 'rating.average': -1, 'rating.count': -1, _id: 1 })
        .limit(50)
        .lean(),
      PricingConfig.getActivePricing(),
    ]);
    const done = await Booking.aggregate([
      { $match: { technician: { $in: people.map((t) => t._id) }, status: { $in: ['verified', 'paid'] } } },
      { $group: { _id: '$technician', n: { $sum: 1 } } },
    ]);
    const jobs = Object.fromEntries(done.map((d) => [String(d._id), d.n]));
    const start = config?.startingPrice(slug, 'general')?.basePrice || 0;
    const data = people.map(({ kyc, hourlyRate, location, ...t }) => {
      const price = hourlyRate || start;
      // [0, 0] is what an account without a location has
      const at = location?.coordinates?.some((n) => n !== 0) ? { coordinates: location.coordinates, address: location.city } : undefined;
      return {
        ...t,
        location: at,
        rating: { average: t.rating?.average || 0, count: t.rating?.count || 0 },
        skills: (t.skills || []).map(({ name, category, yearsOfExperience }) => ({ name, category, yearsOfExperience })),
        availability: { isAvailable: t.availability?.isAvailable !== false },
        completedJobs: jobs[String(t._id)] || 0,
        verification: { isVerified: Boolean(kyc?.verified), verifiedAt: kyc?.verifiedAt || null },
        priceRange: { min: price, max: price },
        paymentPlans: [],
      };
    });
    return res.json({ success: true, message: 'Technicians', category: slug, data, count: data.length });
  } catch (e) {
    return oops(res, e, 'technicians');
  }
};

/** GET /admin/categories: hidden and suggested ones too, with how many people offer each. */
exports.adminList = async (req, res) => {
  try {
    const [rows, counts] = await Promise.all([
      ServiceCategory.find({ deletedAt: null }).populate('suggestedBy', 'firstName lastName').lean(),
      User.aggregate([
        { $match: { role: 'technician', status: 'active', deletedAt: null } },
        { $project: { c: { $setUnion: [{ $ifNull: ['$skills.category', []] }, []] } } },
        { $unwind: '$c' },
        { $group: { _id: '$c', n: { $sum: 1 } } },
      ]),
    ]);
    const by = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    const data = rows
      .map((c) => ({
        _id: c._id, slug: c.slug, displayName: categories.label(c), description: c.description,
        isActive: c.isActive !== false, sortOrder: c.sortOrder ?? null, showOnHomepage: Boolean(c.showOnHomepage),
        waiting: Boolean(c.suggestedAt && c.isActive === false && !c.reviewedAt),
        suggestedBy: c.suggestedBy ? [c.suggestedBy.firstName, c.suggestedBy.lastName].filter(Boolean).join(' ') : null,
        technicians: by[c.slug] || 0,
      }))
      .sort((a, b) => b.waiting - a.waiting || (a.sortOrder ?? 1000) - (b.sortOrder ?? 1000) || a.displayName.localeCompare(b.displayName));
    return res.json({ success: true, message: 'Categories', data, count: data.length });
  } catch (e) {
    return oops(res, e, 'list');
  }
};

exports.adminCreate = async (req, res) => {
  try {
    const out = await categories.add({ name: req.body.displayName, description: req.body.description });
    if (!out) return res.status(400).json({ success: false, message: 'Use letters or numbers in the name.' });
    if (out.existed) return res.status(409).json({ success: false, code: 'EXISTS', message: `“${categories.label(out.category)}” already exists${out.category.isActive === false ? ', but is hidden' : ''}.` });
    await AdminAudit.create({ actor: req.user._id, action: 'category.create', detail: { slug: out.category.slug }, ip: req.ip });
    return res.status(201).json({ success: true, message: `“${categories.label(out.category)}” is on DumuWaks.`, data: { _id: out.category._id, slug: out.category.slug } });
  } catch (e) {
    return oops(res, e, 'create');
  }
};

/** The slug never changes: profiles, bookings and prices point at it. */
exports.adminUpdate = async (req, res) => {
  try {
    const set = {};
    for (const f of ['displayName', 'description', 'isActive', 'sortOrder', 'showOnHomepage']) if (req.body[f] !== undefined) set[f] = req.body[f];
    if (!Object.keys(set).length) return res.status(400).json({ success: false, message: 'Nothing to change.' });
    if (set.isActive !== undefined) set.reviewedAt = new Date();
    const c = await ServiceCategory.findOneAndUpdate({ _id: req.params.id, deletedAt: null }, { $set: set }, { returnDocument: 'after', runValidators: true }).lean();
    if (!c) return res.status(404).json({ success: false, message: 'No such category.' });
    categories.clearCache();
    await AdminAudit.create({ actor: req.user._id, action: 'category.update', detail: { slug: c.slug, ...set, reviewedAt: undefined }, ip: req.ip });
    return res.json({ success: true, message: `“${categories.label(c)}” saved.` });
  } catch (e) {
    return oops(res, e, 'update');
  }
};
