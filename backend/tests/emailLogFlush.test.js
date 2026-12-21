/** send-campaign closed the database while the last log rows were still being written. */
const db = require('./utils/dbHandler');
const EmailLog = require('../src/models/EmailLog');
const { recordEmail, flushEmailLogs } = require('../src/services/email/log');

beforeAll(() => db.connect());
afterAll(() => db.closeDatabase());

it('flushEmailLogs waits for every row started, even ones started while waiting', async () => {
  await EmailLog.deleteMany({});
  for (let i = 0; i < 25; i += 1) recordEmail({ kind: 'campaign', to: `p${i}@example.com`, status: 'sent', campaign: 'account-works' });
  const late = new Promise((r) => setTimeout(() => r(recordEmail({ kind: 'campaign', to: 'late@example.com', status: 'sent' })), 5));
  await new Promise((r) => setTimeout(r, 10));
  await flushEmailLogs();
  await late;
  expect(await EmailLog.countDocuments()).toBe(26);
});
