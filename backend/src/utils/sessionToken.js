const jwt = require('jsonwebtoken');

/**
 * Verify a session (access) token, as issued at login by generateToken.
 *
 * Other tokens are signed with the same secret: the short-lived one handed out
 * between the password and the 2FA code ({ id, requires2FA }) and the signed
 * ID-photo link ({ use: 'id-photo', ... }). Those carry other claims and must
 * never count as a session, so anything but a plain { id } token is refused.
 * Throws like jwt.verify on any failure.
 */
function verifySessionToken(token) {
  const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  if (!decoded || typeof decoded !== 'object' || !decoded.id || decoded.requires2FA || decoded.use) {
    const err = new jwt.JsonWebTokenError('not a session token');
    throw err;
  }
  return decoded;
}

module.exports = { verifySessionToken };
