/**
 * The web host that verification and reset links point at.
 *
 * A wrong value here breaks verification quietly: the email goes out, the
 * link lands on an old host or a 404, and nobody sees an error. In 2026 the
 * live value was the old host (dumuwaks.ementech.co.ke), reachable only
 * through a 301. So the value is checked once at boot and logged loudly
 * (one line, never a crash) when it is missing or not allowed.
 */

const CANONICAL = 'https://dumuwaks.co.ke';

/** Extra hosts a non-production deploy may use (comma-separated CLIENT_WEB_URL_ALLOW). */
const allowList = () =>
  (process.env.CLIENT_WEB_URL_ALLOW || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const isLocal = (url) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);

/** Returns { url, ok, reason } for the configured CLIENT_WEB_URL. */
function checkClientUrl(env = process.env) {
  const raw = (env.CLIENT_WEB_URL || '').trim();
  const url = raw.replace(/\/+$/, '');
  if (!url) return { url: CANONICAL, ok: false, reason: 'missing' };
  if (url === CANONICAL) return { url, ok: true, reason: 'canonical' };
  if (allowList().includes(url)) return { url, ok: true, reason: 'allow-listed' };
  if (env.NODE_ENV !== 'production' && isLocal(url)) return { url, ok: true, reason: 'local' };
  // In production a link to a host nobody allowed is worse than a link to the
  // canonical one, so links fall back to it (and the boot line says so).
  return { url: env.NODE_ENV === 'production' ? CANONICAL : url, ok: false, reason: 'not-allowed' };
}

/** Base URL for links in email. Falls back to the canonical host when unset. */
function clientUrl() {
  return checkClientUrl().url;
}

/** Called once at boot. Logs one line when the value is wrong. */
function warnIfClientUrlWrong(logger = console) {
  const r = checkClientUrl();
  if (!r.ok) {
    // The value itself is not secret, but keep the line short and greppable.
    logger.error(
      `[config] CLIENT_WEB_URL ${r.reason}: email links use ${r.url}. Set CLIENT_WEB_URL=${CANONICAL} (or list a staging host in CLIENT_WEB_URL_ALLOW).`
    );
  }
  return r;
}

module.exports = { CANONICAL, checkClientUrl, clientUrl, warnIfClientUrlWrong };
