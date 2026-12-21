const User = require('../models/User');
const IdCheck = require('../models/IdCheck');

/** How ready the technicians are, for the launch list, the counts and each one's own checklist. */

const RUIRU = [36.9606, -1.1489]; // longitude, latitude
const RADIUS_KM = 25;
const EARTH_KM = 6378.1;

const TECHNICIANS = { role: 'technician', status: 'active', deletedAt: null };
const HAS_SKILL = { 'skills.0': { $exists: true } };
// An account without an area is stored at [0, 0]
const HAS_AREA = { 'location.coordinates.0': { $exists: true }, 'location.coordinates': { $ne: [0, 0] } };
const CHECKED = { 'kyc.verified': true };

const kmBetween = ([lng1, lat1], [lng2, lat2]) => {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(a));
};

const hasArea = (u) => Boolean(u.location?.coordinates?.length === 2 && u.location.coordinates.some((n) => n !== 0));

/** What a technician still has to do before customers can find and pay them. */
const steps = (u, idState) => ({
  email: Boolean(u.isEmailVerified),
  work: Boolean(u.skills?.length),
  area: hasArea(u),
  id: idState === 'approved',
  payout: Boolean(u.payoutDestination?.method),
});

async function readiness() {
  const n = (q) => User.countDocuments({ ...TECHNICIANS, ...q });
  const [total, withSkill, withLocation, idChecked, near] = await Promise.all([
    n({}), n(HAS_SKILL), n(HAS_AREA), n(CHECKED),
    User.find({ ...TECHNICIANS, ...CHECKED, ...HAS_AREA }).select('location.coordinates').lean(),
  ]);
  return {
    technicians: total,
    withSkill,
    withLocation,
    idChecked,
    idCheckedNearRuiru: near.filter((u) => hasArea(u) && kmBetween(u.location.coordinates, RUIRU) <= RADIUS_KM).length,
    radiusKm: RADIUS_KM,
    at: new Date().toISOString(),
  };
}

async function list() {
  const people = await User.find(TECHNICIANS)
    .select('firstName lastName phoneNumber isEmailVerified skills location kyc.verified payoutDestination.method signupSource createdAt')
    .sort({ createdAt: 1 })
    .lean();
  const checks = await IdCheck.aggregate([
    { $match: { technician: { $in: people.map((p) => p._id) } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$technician', status: { $first: '$status' } } },
  ]);
  const last = Object.fromEntries(checks.map((c) => [String(c._id), c.status]));
  return people
    .map((p) => {
      const id = p.kyc?.verified ? 'approved' : last[String(p._id)] === 'approved' ? 'none' : last[String(p._id)] || 'none';
      const done = steps(p, id);
      return {
        _id: p._id,
        name: `${p.firstName} ${p.lastName}`,
        phoneNumber: p.phoneNumber,
        work: (p.skills || []).map((s) => s.name),
        area: hasArea(p) ? p.location.city || p.location.address || 'Set' : null,
        id,
        source: p.signupSource || null,
        joined: p.createdAt,
        missing: Object.keys(done).filter((k) => !done[k]),
      };
    })
    .sort((a, b) => a.missing.length - b.missing.length || a.joined - b.joined);
}

module.exports = { readiness, list, steps, hasArea, kmBetween };
