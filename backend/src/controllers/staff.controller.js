const User = require('../models/User');
const staff = require('../services/staff.service');
const { totpOk } = require('./auth.controller');

/** Staff accounts (admin only). Every change needs the admin's current authenticator code and is recorded. */

const DONE = {
  invite: 'Account created',
  'reset-password': 'Their old password no longer works',
  handover: 'Account handed over. The previous person is signed out',
  'reset-2fa': 'Two-step login removed. They set it up again when they next sign in',
  role: 'Role changed',
  deactivate: 'Account deactivated. They are signed out',
  activate: 'Account active again',
};

exports.list = async (req, res) => {
  try {
    const [people, history] = await Promise.all([staff.list(), staff.recent()]);
    res.json({ success: true, message: 'Staff', data: { people, history }, count: people.length });
  } catch (e) {
    console.error(`[staff] list: ${e.name}`);
    res.status(500).json({ success: false, message: 'Could not load staff' });
  }
};

/** action is fixed by the route's own pattern and checked against the service's list. */
exports.change = async (req, res) => {
  const action = req.params.action || 'invite';
  const target = req.params.id;
  const entry = { actor: req.user._id, action: `staff.${action}`, target, reason: req.body.reason || undefined, ip: req.ip };
  try {
    const me = await User.findById(req.user._id).select('+twoFactorSecret');
    if (!me || !totpOk(me, req.body.totp)) {
      await staff.audit({ ...entry, result: 'refused', code: 'BAD_TOTP' });
      // 403, not 401: a 401 would sign the admin out.
      return res.status(403).json({ success: false, code: 'BAD_TOTP', message: 'That authenticator code is wrong or expired. Use the current one.' });
    }
    const out = action === 'invite' ? await staff.invite(req.body, req.user._id) : await staff.act(action, target, req.body, req.user._id);
    await staff.audit({ ...entry, target: out.user._id, result: 'ok', detail: { ...out.detail, ...(out.mailed !== undefined && { mailed: out.mailed }) } });
    const tail = out.mailed === undefined ? '' : out.mailed
      ? `. We emailed ${out.user.email} a link that works for 1 hour`
      : `. The email to ${out.user.email} could not be sent: use "New sign-in link" to try again`;
    return res.status(action === 'invite' ? 201 : 200).json({ success: true, message: `${DONE[action]}${tail}.`, data: { person: staff.view(out.user, Date.now()), mailed: out.mailed } });
  } catch (e) {
    if (e instanceof staff.StaffError) {
      await staff.audit({ ...entry, result: 'refused', code: e.code }).catch(() => null);
      return res.status(e.status).json({ success: false, code: e.code, message: e.message });
    }
    if (e.code === 11000) return res.status(409).json({ success: false, code: 'IN_USE', message: 'Another account already uses that email address or phone number.' });
    if (e.name === 'ValidationError') {
      return res.status(400).json({ success: false, code: 'INVALID', message: Object.values(e.errors)[0]?.message || 'Check the details.' });
    }
    console.error(`[staff] change failed: ${e.name}`); // the audit row says which
    await staff.audit({ ...entry, result: 'failed' }).catch(() => null);
    return res.status(500).json({ success: false, message: 'That did not work. Check the account before trying again.' });
  }
};
