/**
 * Who may appear on the public site: the technician directory and the
 * public technician count. ONE place, so the rule cannot differ between them.
 *
 * DECISION PENDING (director): today this is "email verified", which means
 * NOBODY — the verification email has not been deliverable since at least
 * 2026-11-09 (SMTP 535), so 0 of 15 technicians qualify. Emen's plan is to
 * vet technicians itself (ID, reference, trade check, approval); when that
 * exists, this filter should name the vetting outcome, not the inbox.
 * Do not widen it to unverified technicians without that decision.
 */
const publiclyListableTechnicianFilter = () => ({
  role: 'technician',
  isEmailVerified: true,
  deletedAt: null,
});

module.exports = { publiclyListableTechnicianFilter };
