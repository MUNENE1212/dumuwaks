/** seed-trade-categories only ever adds: DumuWaks is open to every provider. */
const mongoose = require('mongoose');
const dbHandler = require('./utils/dbHandler');
const { run, TRADES, parseArgs } = require('../src/scripts/seed-trade-categories');

// In production on 2026-12-21, all active
const EXISTING = ['nail-technicians', 'makeup-artists', 'event-decorators', 'photographers', 'djs', 'tutors', 'gardeners', 'cooks-chefs', 'laundry-services', 'nannies-babysitters', 'drivers'];

describe('seed-trade-categories', () => {
  let col;
  beforeAll(() => dbHandler.connect());
  afterAll(() => dbHandler.closeDatabase());
  beforeEach(async () => {
    col = mongoose.connection.db.collection('servicecategories');
    await col.deleteMany({});
    await col.insertMany(EXISTING.map((slug, i) => ({ slug, name: slug, displayName: slug, isActive: true, order: i })));
  });

  it('is a dry run unless --apply is given', async () => {
    expect(parseArgs([])).toEqual({ apply: false });
    const plan = await run(col);
    expect(plan.create).toHaveLength(TRADES.length);
    expect(await col.countDocuments()).toBe(EXISTING.length);
  });

  it('adds the trades and leaves every existing category exactly as it was', async () => {
    const before = await col.find({ slug: { $in: EXISTING } }).sort({ _id: 1 }).toArray();
    await run(col, { apply: true });
    expect(await col.countDocuments({ isActive: true })).toBe(EXISTING.length + TRADES.length);
    expect(await col.find({ slug: { $in: EXISTING } }).sort({ _id: 1 }).toArray()).toEqual(before);
  });

  it('run again, adds nothing and keeps what an admin changed', async () => {
    await run(col, { apply: true });
    await col.updateOne({ slug: 'welding' }, { $set: { isActive: false, displayName: 'Metal work' } });
    const again = await run(col, { apply: true });
    expect(again.create).toEqual([]);
    expect(await col.findOne({ slug: 'welding' })).toMatchObject({ isActive: false, displayName: 'Metal work' });
  });
});
