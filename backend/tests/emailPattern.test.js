/**
 * The email check answers fast on any input, and takes the addresses real
 * customers have (domain endings longer than three letters included).
 */
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const { isValidEmail } = require('../src/utils/helpers');

beforeAll(() => db.connect());
afterAll(() => db.closeDatabase());

const slowShapes = [
  `${'a'.repeat(40)}@studio.online`,
  `${'a'.repeat(40)}!`,
  `a@${'a'.repeat(40)}!`,
  `${'a.'.repeat(60)}@x`,
];

it.each(slowShapes)('answers within 50 ms: %s', (input) => {
  const t = Date.now();
  isValidEmail(input);
  expect(Date.now() - t).toBeLessThan(50);
});

it.each(['jane@studio.online', 'kamau.otieno@ementech.co.ke', 'a+b@example.email', 'x_y-z@sub.domain.africa'])('accepts %s', (e) => {
  expect(isValidEmail(e)).toBe(true);
});

it.each(['no-at.example.com', 'a@nodot', 'two@@example.com', 'sp ace@example.com', `${'a'.repeat(250)}@example.com`, 42, null])('refuses %s', (e) => {
  expect(isValidEmail(e)).toBe(false);
});

it('the User model validates such an address quickly and accepts a .online one', async () => {
  const t = Date.now();
  const user = new User({ firstName: 'Jane', lastName: 'Wanjiru', email: `${'a'.repeat(40)}@studio.online`, phoneNumber: '+254700000777', password: 'long-enough-pass-1', role: 'customer' });
  const err = user.validateSync();
  expect(Date.now() - t).toBeLessThan(200);
  expect(err?.errors?.email).toBeUndefined();
});
