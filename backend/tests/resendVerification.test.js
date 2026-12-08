const dbHandler = require('./utils/dbHandler');
const mongoose = require('mongoose');
const { run, parseArgs } = require('../src/scripts/resend-verification');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 8, 9, 0, 0);

describe('resend-verification backfill', () => {
  let users;

  beforeAll(async () => {
    await dbHandler.connect();
    users = mongoose.connection.db.collection('users');
  });
  afterAll(async () => dbHandler.closeDatabase());
  beforeEach(async () => users.deleteMany({}));
  afterEach(async () => dbHandler.clearDatabase());

  const seed = () =>
    users.insertMany([
      { email: 't1@example.com', phoneNumber: '+254700000011', role: 'technician', status: 'active', isEmailVerified: false, createdAt: new Date(1) },
      { email: 't2@example.com', phoneNumber: '+254700000012', role: 'technician', status: 'active', isEmailVerified: false, createdAt: new Date(2) },
      { email: 't3@example.com', phoneNumber: '+254700000013', role: 'technician', status: 'active', isEmailVerified: false, emailVerificationSentAt: new Date(NOW - DAY / 2), createdAt: new Date(3) },
      { email: 't4@example.com', phoneNumber: '+254700000014', role: 'technician', status: 'suspended', isEmailVerified: false, createdAt: new Date(4) },
      { email: 't5@example.com', phoneNumber: '+254700000015', role: 'technician', status: 'active', isEmailVerified: true, createdAt: new Date(5) },
      { email: 'c1@example.com', phoneNumber: '+254700000021', role: 'customer', status: 'active', isEmailVerified: false, createdAt: new Date(6) },
    ]);

  it('refuses --apply without --role and --limit', () => {
    expect(() => parseArgs(['--apply'])).toThrow(/--role/);
    expect(() => parseArgs(['--apply', '--role', 'technician'])).toThrow(/--limit/);
    expect(() => parseArgs(['--role', 'boss'])).toThrow(/--role/);
    expect(parseArgs([])).toEqual({ apply: false, role: null, limit: null });
  });

  it('dry run counts by role and changes nothing', async () => {
    await seed();
    const before = await users.find().toArray();
    const send = jest.fn();
    const report = await run(users, parseArgs([]), send, NOW);
    expect(send).not.toHaveBeenCalled();
    expect(await users.find().toArray()).toEqual(before);
    expect(report.mode).toBe('dry-run');
    expect(report.eligible).toBe(3); // t1, t2, c1
    expect(report.byRole.find((r) => r._id === 'technician')).toMatchObject({ unverified: 4, active: 3, sentLast24h: 1 });
    expect(JSON.stringify(report)).not.toContain('@');
  });

  it('--apply sends to at most --limit of the role, oldest first, and stores the token hashed', async () => {
    await seed();
    const send = jest.fn().mockResolvedValue({});
    const report = await run(users, parseArgs(['--apply', '--role', 'technician', '--limit', '1']), send, NOW);
    expect(report).toMatchObject({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].email).toBe('t1@example.com');
    const t1 = await users.findOne({ email: 't1@example.com' });
    expect(t1.emailVerificationSentAt).toEqual(new Date(NOW));
    expect(t1.emailVerificationToken).toMatch(/^[a-f0-9]{64}$/);
    expect(t1.emailVerificationToken).not.toBe(send.mock.calls[0][1]);
  });

  it('is idempotent within 24 hours: a second run skips who it already mailed', async () => {
    await seed();
    const send = jest.fn().mockResolvedValue({});
    const opts = parseArgs(['--apply', '--role', 'technician', '--limit', '10']);
    expect((await run(users, opts, send, NOW)).sent).toBe(2); // t1, t2 (t3 mailed 12 h ago)
    expect((await run(users, opts, send, NOW + 60 * 1000)).sent).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a failed send is counted and not recorded as sent', async () => {
    await seed();
    const send = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { mailState: 'auth_failed' }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const report = await run(users, parseArgs(['--apply', '--role', 'customer', '--limit', '5']), send, NOW);
    expect(report).toMatchObject({ sent: 0, failed: 1 });
    expect((await users.findOne({ email: 'c1@example.com' })).emailVerificationSentAt).toBeUndefined();
    console.error.mockRestore();
  });
});
