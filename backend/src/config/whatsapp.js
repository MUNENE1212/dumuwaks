/**
 * WhatsApp channel configuration (Evolution API v2, Baileys/QR mode).
 *
 * Evolution runs on the Emen VPS (see baitech-infra/dumuwaks-evolution/).
 * Dumuwaks talks to it over HTTP with the instance API key, and Evolution
 * posts inbound events to POST /api/v1/whatsapp/webhook/:secret.
 */

const env = process.env;

const config = {
  enabled: env.WHATSAPP_ENABLED === 'true',
  apiUrl: (env.EVOLUTION_API_URL || 'http://127.0.0.1:8083').replace(/\/+$/, ''),
  apiKey: env.EVOLUTION_API_KEY || '',
  instance: env.EVOLUTION_INSTANCE || 'dumuwaks',
  webhookSecret: env.WHATSAPP_WEBHOOK_SECRET || '',
  /** Public base the webhook URL is built from when syncing it to Evolution. */
  webhookBaseUrl: (env.WHATSAPP_WEBHOOK_BASE_URL || 'https://dumuwaks.co.ke').replace(/\/+$/, ''),
  siteUrl: (env.SITE_URL || 'https://dumuwaks.co.ke').replace(/\/+$/, ''),
  /** Default country code for numbers typed locally (07xx / 01xx). */
  defaultCountryCode: env.WHATSAPP_DEFAULT_CC || '254',
  /** Minimum gap between outbound messages from one process, to stay under WhatsApp's spam heuristics. */
  sendIntervalMs: parseInt(env.WHATSAPP_SEND_INTERVAL_MS, 10) || 1200,
  /** A conversation left idle this long returns to the menu. */
  sessionIdleMs: 30 * 60 * 1000,
  /** After a customer asks for a person, the bot stays quiet this long. */
  humanHandoffMs: 12 * 60 * 60 * 1000,
};

config.isConfigured = () => Boolean(config.enabled && config.apiUrl && config.apiKey && config.instance);

/**
 * The Emen line (0799) carries DumuWaks' booking updates: one WhatsApp number
 * for every Emen service, inbound only (director, 2026-12-22). DumuWaks hands
 * an update to the line's POST /api/outbound/updates with a service token that
 * can do nothing else (scope updates:send); the line decides whether it may go
 * (the person wrote to 0799, no STOP, quiet hours, a daily cap) and sends it.
 * The gateway above (:8083) was never paired and is retired.
 */
config.line = {
  updatesUrl: (env.EMEN_LINE_UPDATES_URL || 'http://127.0.0.1:5001/api/outbound/updates').trim(),
  token: (env.EMEN_LINE_TOKEN || '').trim(),
  timeoutMs: 8000,
};
config.lineConfigured = () => Boolean(config.line.updatesUrl && /^svc_/.test(config.line.token));

module.exports = config;
