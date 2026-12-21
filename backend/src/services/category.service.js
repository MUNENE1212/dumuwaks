const mongoose = require('mongoose');
const ServiceCategory = require('../models/ServiceCategory');
const { STARTER_CATEGORIES, STARTER_SLUGS, SLUG } = require('../config/categories');

/**
 * The one list of what people can offer and book. DumuWaks is open to every
 * service provider: a kind of work that is missing can be added by anyone
 * offering it (suggest). It works on their profile at once, and an admin
 * decides when it joins the public list. Hiding a category never breaks a
 * profile or booking that already uses it.
 */

const LAST = 1000; // no order set: after the ones that have one
const TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 60 * 1000; // each process keeps its own copy
let cache = { at: 0, rows: null };
const clearCache = () => {
  cache = { at: 0, rows: null };
};

const label = (c) => c.displayName || c.name;
const starterRows = STARTER_CATEGORIES.map(([slug, displayName, , icon, description, keywords], i) => ({ slug, displayName, name: displayName, icon, description, sortOrder: i + 1, isActive: true, meta: { keywords } }));

async function all() {
  if (cache.rows && Date.now() - cache.at < TTL_MS) return cache.rows;
  const stored = await ServiceCategory.find({ deletedAt: null }).lean();
  const rows = stored.length ? stored : starterRows;
  rows.sort((a, b) => (a.sortOrder ?? LAST) - (b.sortOrder ?? LAST) || label(a).localeCompare(label(b)));
  cache = { at: Date.now(), rows };
  return rows;
}

const active = async () => (await all()).filter((c) => c.isActive !== false);
const activeSlugs = async () => (await active()).map((c) => c.slug);

/** Anything ever listed or suggested is valid to store, hidden ones too. */
async function isKnown(slug) {
  if (typeof slug !== 'string' || slug.length > 80 || !SLUG.test(slug)) return false;
  if (STARTER_SLUGS.includes(slug)) return true;
  if ((await all()).some((c) => c.slug === slug)) return true;
  return Boolean(await ServiceCategory.exists({ slug })); // added by another process a moment ago
}

/** Accepts a slug or a category's id; returns the slug, or null. */
async function toSlug(value) {
  if (!value) return null;
  const v = String(value._id || value);
  if (/^[a-f0-9]{24}$/i.test(v) && mongoose.isValidObjectId(v)) {
    return (await ServiceCategory.findById(v).select('slug').lean())?.slug || null;
  }
  return (await isKnown(v)) ? v : null;
}

const slugify = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');

async function findSame(name) {
  const key = squash(name);
  return (await all()).find((c) => squash(label(c)) === key || squash(c.name) === key || squash(c.slug) === key) || null;
}

/** By an admin: public at once. By a provider: usable by them, waiting for an admin. */
async function add({ name, description, suggestedBy }) {
  const displayName = String(name).trim().replace(/\s+/g, ' ');
  const slug = slugify(displayName);
  if (!slug) return null;
  const same = await findSame(displayName);
  if (same) return { category: same, existed: true };
  try {
    const category = await ServiceCategory.create({
      name: displayName,
      slug,
      displayName,
      description: description || `${displayName} services.`,
      icon: 'wrench',
      isActive: !suggestedBy,
      sortOrder: LAST,
      ...(suggestedBy && { suggestedBy, suggestedAt: new Date() }),
    });
    clearCache();
    return { category: category.toObject(), existed: false };
  } catch (e) {
    if (e.code !== 11000) throw e;
    clearCache(); // someone added it at the same moment
    const category = await ServiceCategory.findOne({ slug }).lean();
    if (!category) throw e;
    return { category, existed: true };
  }
}

/** A mongoose path for a category slug; use it instead of an enum. */
const categoryField = (options = {}) => ({
  type: String,
  trim: true,
  ...options,
  validate: {
    validator: (v) => v == null || v === '' || isKnown(v),
    message: 'That is not a kind of work on DumuWaks. Choose one from the list, or add it.',
  },
});

module.exports = { all, active, activeSlugs, isKnown, toSlug, add, label, slugify, categoryField, clearCache };
