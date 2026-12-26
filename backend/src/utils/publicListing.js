/**
 * Who may appear on the public site: the provider directory and the public
 * count. ONE place, so the rule cannot differ between them.
 *
 * Anyone offering a service may be listed (director, 2026-12-21: the platform
 * is open to every kind of work). The bar is a working email address they
 * proved, and an account in good standing. Mail is delivered again since
 * 2026-12-21, so verifying is possible for everyone.
 */
const publiclyListableTechnicianFilter = () => ({
  role: 'technician',
  isEmailVerified: true,
  status: 'active',
  deletedAt: null,
});

module.exports = { publiclyListableTechnicianFilter };
