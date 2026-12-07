/**
 * sms.service — direct Africa's Talking REST call (the SDK was removed
 * because it dragged an unfixable @hapi/joi advisory into the deploy gate).
 */

const sms = require('../src/services/sms.service');

const okBody = (statusCode = 101, status = 'Success') => ({
  SMSMessageData: {
    Message: 'Sent to 1/1 Total Cost: KES 0.8000',
    Recipients: [{ statusCode, number: '+254700000000', status, cost: 'KES 0.8000', messageId: 'ATXid_1' }],
  },
});

const mockFetch = (status, body) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
};

describe('sms.service', () => {
  const env = { ...process.env };
  const realFetch = global.fetch;

  beforeEach(() => {
    process.env.AT_USERNAME = 'emen';
    process.env.AT_API_KEY = 'test-key';
    process.env.AT_SENDER_ID = 'DUMUWAKS';
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
    console.error.mockRestore();
  });

  it('POSTs a form to the live endpoint with the key in the apiKey header', async () => {
    mockFetch(201, okBody());

    const out = await sms.sendSMS('+254700000000', 'hello');

    expect(out.success).toBe(true);
    expect(out.result.SMSMessageData.Recipients[0].messageId).toBe('ATXid_1');

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.africastalking.com/version1/messaging');
    expect(init.method).toBe('POST');
    expect(init.headers.apiKey).toBe('test-key');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    const form = Object.fromEntries(init.body);
    expect(form).toEqual({ username: 'emen', to: '+254700000000', message: 'hello', from: 'DUMUWAKS' });
  });

  it('uses the sandbox endpoint for the sandbox username', async () => {
    process.env.AT_USERNAME = 'sandbox';
    mockFetch(201, okBody());

    await sms.sendSMS('+254700000000', 'hi');

    expect(global.fetch.mock.calls[0][0]).toBe('https://api.sandbox.africastalking.com/version1/messaging');
  });

  it('throws when AT answers an HTTP error (auth failures are plain text)', async () => {
    mockFetch(401, 'The supplied authentication is invalid');

    await expect(sms.sendSMS('+254700000000', 'x')).rejects.toThrow(/HTTP 401/);
  });

  it('throws when AT accepts the request but no recipient', async () => {
    mockFetch(201, okBody(403, 'InvalidPhoneNumber'));

    await expect(sms.sendSMS('+2547', 'x')).rejects.toThrow(/InvalidPhoneNumber/);
  });

  it('refuses to call out when credentials are missing', async () => {
    delete process.env.AT_API_KEY;
    global.fetch = jest.fn();

    await expect(sms.sendSMS('+254700000000', 'x')).rejects.toThrow(/not configured/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('never logs the number or the key', async () => {
    mockFetch(401, 'bad key');

    await expect(sms.sendSMS('+254711111111', 'secret text')).rejects.toThrow();

    const logged = console.error.mock.calls.flat().join(' ');
    expect(logged).not.toMatch(/254711111111|test-key|secret text/);
  });

  it('keeps the helper interface', async () => {
    mockFetch(201, okBody());

    await sms.sendVerificationCode('+254700000000', '123456');

    const form = Object.fromEntries(global.fetch.mock.calls[0][1].body);
    expect(form.message).toMatch(/123456/);
  });
});
