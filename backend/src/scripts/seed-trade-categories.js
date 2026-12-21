#!/usr/bin/env node
/**
 * Make the service categories describe the trades DumuWaks technicians do.
 *
 * It only adds. DumuWaks is open to every service provider (director,
 * 2026-12-21), so the categories already there (nails, DJs, nannies…) stay
 * as they are, and a category an admin has edited or hidden is left alone.
 * Admins hide and show categories in Admin → Services.
 *
 * DRY BY DEFAULT: it writes nothing unless --apply is given.
 *
 *   node src/scripts/seed-trade-categories.js            # plan only
 *   node src/scripts/seed-trade-categories.js --apply    # write
 *
 * It writes through the raw collection, in the shape production's documents
 * already have (displayName, categoryType, tags, order…), not through the
 * Mongoose model, whose schema has drifted from the stored documents and
 * would drop those fields.
 */

require('dotenv').config();
const mongoose = require('mongoose');

const { STARTER_CATEGORIES: TRADES } = require('../config/categories');

const tradeDoc = ([slug, name, displayName, icon, description, tags], i) => ({
  slug,
  name,
  displayName,
  icon,
  description,
  tags,
  parentCategory: null,
  level: 0,
  path: [],
  categoryType: 'trade',
  isActive: true,
  isFeatured: i < 6,
  showOnHomepage: i < 6,
  order: i + 1,
  sortOrder: i + 1,
  deletedAt: null,
  meta: { keywords: tags, searchBoost: 1 },
  seo: {
    metaTitle: `${displayName} near you | DumuWaks`,
    metaDescription: description,
    keywords: tags,
  },
});

const parseArgs = (argv) => ({ apply: argv.includes('--apply') });

/**
 * Compute and (optionally) apply the plan against a collection.
 * Returns the plan so tests and the operator see the same thing.
 */
async function run(collection, { apply = false } = {}) {
  const now = new Date();
  const plan = { create: [], kept: [] };
  for (const [i, row] of TRADES.entries()) {
    const doc = tradeDoc(row, i);
    if (await collection.findOne({ slug: doc.slug }, { projection: { _id: 1 } })) {
      plan.kept.push(doc.slug);
      continue;
    }
    plan.create.push(doc.slug);
    if (apply) {
      await collection.updateOne(
        { slug: doc.slug },
        { $setOnInsert: { ...doc, createdAt: now, updatedAt: now, stats: { providerCount: 0, bookingCount: 0, reviewCount: 0, averageRating: 0 } } },
        { upsert: true }
      );
    }
  }
  return plan;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set');
    process.exit(2);
  }
  await mongoose.connect(uri);
  try {
    const plan = await run(mongoose.connection.db.collection('servicecategories'), opts);
    console.log(opts.apply ? 'APPLIED:' : 'PLAN (dry run, nothing written; pass --apply to write):');
    for (const [k, v] of Object.entries(plan)) console.log(`  ${k.padEnd(10)} ${v.length}  ${v.join(', ')}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('seed-trade-categories failed:', err.message);
    process.exit(1);
  });
}

module.exports = { run, TRADES, parseArgs };
