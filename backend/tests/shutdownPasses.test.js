/**
 * A deploy stops the old process while a pricing pass may be walking every
 * category, two database calls each. Once shutdown has begun the pass stops
 * at the next category instead of querying a database that is closing.
 */
const db = require('./utils/dbHandler');
const lifecycle = require('../src/config/lifecycle');
const categoryService = require('../src/services/category.service');
const { getMarketRates, getSurgeAlerts } = require('../src/services/dynamicPricing.service');

const SLUGS = ['plumbing', 'electrical', 'carpentry', 'painting'];

beforeAll(async () => {
  await db.connect();
});

afterAll(async () => {
  await db.closeDatabase();
});

beforeEach(() => {
  jest.spyOn(categoryService, 'activeSlugs').mockResolvedValue(SLUGS);
});

afterEach(() => {
  lifecycle._reset();
  jest.restoreAllMocks();
});

it('covers every category in normal running', async () => {
  const out = await getMarketRates();
  expect(out.success).toBe(true);
  expect(Object.keys(out.rates).sort()).toEqual([...SLUGS].sort());
});

it('stops at once when shutdown has begun', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  lifecycle.beginShutdown();

  const rates = await getMarketRates();
  const alerts = await getSurgeAlerts();

  expect(rates.rates).toEqual({});
  expect(alerts.alerts).toEqual([]);
  expect(errors).not.toHaveBeenCalled();
});
