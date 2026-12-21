/** What the site says about paying must be the same everywhere, and true for how we take payments now. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const wording = require('../src/config/paymentWording.json');

it('the three copies are the same', () => {
  const ours = read('backend/src/config/paymentWording.json');
  expect(read('frontend/src/config/paymentWording.json')).toBe(ours);
  expect(read('seo/src/lib/paymentWording.json')).toBe(ours);
});

it('both sets say the same kinds of thing', () => {
  expect(Object.keys(wording.manual_mpesa)).toEqual(Object.keys(wording.intasend));
});

it('while payments are by hand, nothing a customer reads promises escrow', () => {
  if (wording.provider !== 'manual_mpesa') return;
  const promise = /escrow|held (until|by|in)|holds? (it|the money|your money)|stays? frozen|released automatically|auto-refund/i;
  expect(JSON.stringify(wording.manual_mpesa)).not.toMatch(promise);
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${dir}/${f.name}`) : [`${dir}/${f.name}`]));
  const files = [
    ...['About', 'FAQ', 'HowItWorks', 'Register', 'CreateBookingFlow'].map((p) => `frontend/src/pages/${p}.tsx`),
    ...walk('frontend/src/components/layout'), ...walk('frontend/src/components/bookings'), 'frontend/index.html',
    ...walk('seo/src').filter((f) => !f.endsWith('paymentWording.json')),
    'backend/src/services/whatsapp/messages.js', 'backend/src/routes/dumubot.routes.js', 'backend/src/controllers/dumubot.controller.js', 'backend/src/scripts/seed-faqs.js',
  ].filter((f) => !/\.test\./.test(f));
  const code = /^\s*(\*|\/\/|\/\*|\{\/\*)|[a-z]Escrow|escrow[A-Z]|require\(|import /; // identifiers and comments, not copy
  const found = files.flatMap((f) => read(f).split('\n').map((l, i) => [`${f}:${i + 1}`, l]).filter(([, l]) => promise.test(l) && !code.test(l)).map(([at, l]) => `${at} ${l.trim().slice(0, 120)}`));
  expect(found).toEqual([]);
});
