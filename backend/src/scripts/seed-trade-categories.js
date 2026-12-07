#!/usr/bin/env node
/**
 * Make the service categories describe the trades DumuWaks technicians do.
 *
 * Measured 2026-12-07: production's 11 active categories are nails, makeup,
 * DJs, nannies, drivers and the like. The technicians who registered listed
 * electrical, plumbing, networking and electronic repair, and Emen sells
 * CCTV, network setup, laptop/phone repair, TV mounting, solar and smart
 * home. None of those had a category.
 *
 * What it does:
 *   - upserts the TRADES below by slug (re-running changes nothing new);
 *   - sets isActive:false on the LEGACY categories listed below. It never
 *     deletes a category, so a booking or profile that points at one keeps
 *     its reference, and the change is reversible by flipping the flag.
 *
 * DRY BY DEFAULT. It prints the plan and writes nothing unless --apply is
 * given. Running it against production is the director's call.
 *
 *   node src/scripts/seed-trade-categories.js            # plan only
 *   node src/scripts/seed-trade-categories.js --apply    # write
 *   node src/scripts/seed-trade-categories.js --restore  # re-activate legacy, plan only
 *   node src/scripts/seed-trade-categories.js --restore --apply
 *
 * It writes through the raw collection, in the shape production's documents
 * already have (displayName, categoryType, tags, order…), not through the
 * Mongoose model, whose schema has drifted from the stored documents and
 * would drop those fields.
 */

require('dotenv').config();
const mongoose = require('mongoose');

const TRADES = [
  ['electrical', 'Electrical', 'Electricians', 'zap', 'Wiring, sockets and switches, lighting, fault finding, consumer units and electrical repairs for homes and businesses.', ['electrician', 'wiring', 'sockets', 'lighting', 'fault', 'power']],
  ['plumbing', 'Plumbing', 'Plumbers', 'droplet', 'Pipes, leaks, taps, toilets, water tanks, pumps, PPR plumbing and water heaters.', ['plumber', 'pipes', 'leaks', 'pump', 'water heater', 'ppr']],
  ['cctv-security', 'CCTV & Security', 'CCTV & Security Installers', 'cctv', 'CCTV cameras, DVR/NVR setup, alarms, intercoms and access control.', ['cctv', 'camera', 'dvr', 'nvr', 'alarm', 'intercom', 'security']],
  ['networking-wifi', 'Networking & Wi-Fi', 'Network & Wi-Fi Technicians', 'wifi', 'Home and office networks, Wi-Fi coverage, routers, cabling and internet setup.', ['network', 'wifi', 'router', 'internet', 'cabling', 'lan']],
  ['computer-laptop-repair', 'Computer & Laptop Repair', 'Computer & Laptop Technicians', 'laptop', 'Laptop and desktop repair, screens, batteries, keyboards, upgrades, software and data recovery.', ['laptop', 'computer', 'repair', 'screen', 'battery', 'data recovery']],
  ['phone-repair', 'Phone Repair', 'Phone Repair Technicians', 'smartphone', 'Phone screens, batteries, charging ports, water damage and software repairs.', ['phone', 'screen', 'battery', 'charging port', 'water damage']],
  ['tv-home-theatre', 'TV Mounting & Home Theatre', 'TV & Home Theatre Installers', 'tv', 'TV wall mounting, home theatre and sound system installation and setup.', ['tv mounting', 'home theatre', 'sound system', 'wall mount']],
  ['solar-installation', 'Solar Installation', 'Solar Installers', 'sun', 'Solar panels, inverters, batteries, solar water heaters and maintenance.', ['solar', 'inverter', 'panels', 'solar water heater', 'battery']],
  ['appliance-repair', 'Appliance Repair', 'Appliance Repair Technicians', 'refrigerator', 'Fridges, cookers, washing machines, microwaves and other home appliances.', ['fridge', 'cooker', 'washing machine', 'microwave', 'appliance']],
  ['smart-home', 'Smart Home', 'Smart Home Installers', 'house', 'Smart lighting, smart switches, sensors and home automation setup.', ['smart home', 'automation', 'smart lighting', 'sensors']],
];

// The 11 categories found in production on 2026-12-07. Deactivated, never deleted.
const LEGACY = [
  'nail-technicians', 'makeup-artists', 'event-decorators', 'photographers', 'djs', 'tutors',
  'gardeners', 'cooks-chefs', 'laundry-services', 'nannies-babysitters', 'drivers',
];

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

const parseArgs = (argv) => ({
  apply: argv.includes('--apply'),
  restore: argv.includes('--restore'),
});

/**
 * Compute and (optionally) apply the plan against a collection.
 * Returns the plan so tests and the operator see the same thing.
 */
async function run(collection, { apply = false, restore = false } = {}) {
  const now = new Date();
  const plan = { create: [], update: [], unchanged: [], deactivate: [], reactivate: [] };

  if (!restore) {
    for (const [i, row] of TRADES.entries()) {
      const doc = tradeDoc(row, i);
      const existing = await collection.findOne({ slug: doc.slug });
      if (!existing) plan.create.push(doc.slug);
      else if (existing.isActive === true && existing.displayName === doc.displayName && existing.description === doc.description) plan.unchanged.push(doc.slug);
      else plan.update.push(doc.slug);

      if (apply) {
        await collection.updateOne(
          { slug: doc.slug },
          { $set: { ...doc, updatedAt: now }, $setOnInsert: { createdAt: now, stats: { providerCount: 0, bookingCount: 0, reviewCount: 0, averageRating: 0 } } },
          { upsert: true }
        );
      }
    }
  }

  const legacy = await collection.find({ slug: { $in: LEGACY } }).project({ slug: 1, isActive: 1 }).toArray();
  for (const c of legacy) {
    if (!restore && c.isActive !== false) plan.deactivate.push(c.slug);
    if (restore && c.isActive === false) plan.reactivate.push(c.slug);
  }
  if (apply && plan.deactivate.length) {
    await collection.updateMany({ slug: { $in: plan.deactivate } }, { $set: { isActive: false, updatedAt: now } });
  }
  if (apply && plan.reactivate.length) {
    await collection.updateMany({ slug: { $in: plan.reactivate } }, { $set: { isActive: true, updatedAt: now } });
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

module.exports = { run, TRADES, LEGACY, parseArgs };
