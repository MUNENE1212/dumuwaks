/**
 * Brand facts the backend puts in front of people (email footers).
 * The phone number must agree with brand.registry.json (company.nap.phone);
 * tests/brandConfig.test.js holds them together.
 */

const SITE_URL = 'https://dumuwaks.co.ke';

module.exports = {
  name: 'DumuWaks',
  siteUrl: SITE_URL,
  /** Absolute, because mail clients have no base URL. */
  logoUrl: `${SITE_URL}/images/logo-small.png`,
  /** Digits only, E.164 without the plus. */
  whatsappNumber: '254799954672',
  whatsappDisplay: '0799 954 672',
  supportEmail: () => process.env.SUPPORT_EMAIL || 'support@dumuwaks.co.ke',
  whatsappLink: (text = 'Hi DumuWaks') =>
    `https://wa.me/254799954672?text=${encodeURIComponent(text)}`,
  /**
   * 0799 answers every Emen service (2026-12-22): a link says it is DumuWaks
   * and ends with the reference the line routes on (frontend config/brand.ts,
   * ementech lineRefs.js). `page` is 1-12 capitals or digits.
   */
  whatsappHelpLink: (page = 'EMAIL') =>
    `https://wa.me/254799954672?text=${encodeURIComponent(`DumuWaks: I need help (ref DW-HELP-${page})`)}`,
};
