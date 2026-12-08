const { checkClientUrl, warnIfClientUrlWrong, CANONICAL } = require('../src/config/clientUrl');

describe('CLIENT_WEB_URL check', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('accepts the canonical host, with or without a trailing slash', () => {
    expect(checkClientUrl({ CLIENT_WEB_URL: 'https://dumuwaks.co.ke/', NODE_ENV: 'production' })).toEqual({ url: CANONICAL, ok: true, reason: 'canonical' });
  });

  it('flags a missing value and falls back to the canonical host', () => {
    expect(checkClientUrl({ NODE_ENV: 'production' })).toEqual({ url: CANONICAL, ok: false, reason: 'missing' });
  });

  it('flags the old host in production and links to the canonical one', () => {
    expect(checkClientUrl({ CLIENT_WEB_URL: 'https://dumuwaks.ementech.co.ke', NODE_ENV: 'production' }))
      .toEqual({ url: CANONICAL, ok: false, reason: 'not-allowed' });
  });

  it('accepts an allow-listed staging host', () => {
    process.env.CLIENT_WEB_URL_ALLOW = 'https://staging.dumuwaks.co.ke, https://other.example';
    expect(checkClientUrl({ CLIENT_WEB_URL: 'https://staging.dumuwaks.co.ke', NODE_ENV: 'production' }).ok).toBe(true);
  });

  it('accepts localhost outside production only', () => {
    expect(checkClientUrl({ CLIENT_WEB_URL: 'http://localhost:5173', NODE_ENV: 'development' }).ok).toBe(true);
    expect(checkClientUrl({ CLIENT_WEB_URL: 'http://localhost:5173', NODE_ENV: 'production' }).ok).toBe(false);
  });

  it('logs one line when wrong and nothing when right', () => {
    const logger = { error: jest.fn() };
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_WEB_URL = 'https://dumuwaks.ementech.co.ke';
    warnIfClientUrlWrong(logger);
    expect(logger.error).toHaveBeenCalledTimes(1);
    process.env.CLIENT_WEB_URL = CANONICAL;
    warnIfClientUrlWrong(logger);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('brand config', () => {
  it('the WhatsApp number agrees with brand.registry.json', () => {
    const registry = require('../../brand.registry.json');
    const brand = require('../src/config/brand');
    expect(brand.whatsappNumber).toBe(registry.company.nap.phone.replace(/\D/g, ''));
  });
});
