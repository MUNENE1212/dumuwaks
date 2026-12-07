/**
 * seed-trade-categories: dry by default, idempotent, never deletes,
 * reversible.
 */

const mongoose = require('mongoose');
const dbHandler = require('./utils/dbHandler');
const { run, TRADES, LEGACY, parseArgs } = require('../src/scripts/seed-trade-categories');

describe('seed-trade-categories', () => {
  let col;

  beforeAll(async () => {
    await dbHandler.connect();
  });

  afterAll(async () => {
    await dbHandler.closeDatabase();
  });

  beforeEach(async () => {
    col = mongoose.connection.db.collection('servicecategories');
    // Production on 2026-12-07: the 11 legacy categories, all active.
    await col.insertMany(LEGACY.map((slug, i) => ({ slug, name: slug, displayName: slug, isActive: true, order: i })));
  });

  afterEach(async () => {
    await col.deleteMany({});
  });

  it('is a dry run unless --apply is given', async () => {
    expect(parseArgs([])).toEqual({ apply: false, restore: false });

    const plan = await run(col);

    expect(plan.create).toHaveLength(TRADES.length);
    expect(plan.deactivate).toHaveLength(LEGACY.length);
    expect(await col.countDocuments()).toBe(LEGACY.length);
    expect(await col.countDocuments({ isActive: true })).toBe(LEGACY.length);
  });

  it('applies: trades active, legacy inactive, nothing deleted', async () => {
    await run(col, { apply: true });

    expect(await col.countDocuments()).toBe(LEGACY.length + TRADES.length);
    expect(await col.countDocuments({ isActive: true, slug: { $in: LEGACY } })).toBe(0);
    const active = await col.find({ isActive: true }).project({ slug: 1 }).toArray();
    expect(active.map((c) => c.slug).sort()).toEqual(TRADES.map((t) => t[0]).sort());
  });

  it('is idempotent', async () => {
    await run(col, { apply: true });
    const again = await run(col, { apply: true });

    expect(again.create).toHaveLength(0);
    expect(again.update).toHaveLength(0);
    expect(again.deactivate).toHaveLength(0);
    expect(again.unchanged).toHaveLength(TRADES.length);
    expect(await col.countDocuments()).toBe(LEGACY.length + TRADES.length);
  });

  it('can be reversed with --restore', async () => {
    await run(col, { apply: true });
    const plan = await run(col, { apply: true, restore: true });

    expect(plan.reactivate).toHaveLength(LEGACY.length);
    expect(await col.countDocuments({ isActive: true, slug: { $in: LEGACY } })).toBe(LEGACY.length);
  });

  it('writes documents the categories endpoint will list', async () => {
    await run(col, { apply: true });
    const ServiceCategory = require('../src/models/ServiceCategory');

    const listed = await ServiceCategory.findActive().lean();

    expect(listed.map((c) => c.slug)).toEqual(TRADES.map((t) => t[0]));
  });
});
