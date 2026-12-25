/**
 * The address check used by the User model and helpers.isValidEmail.
 *
 * Linear: no part can be matched more than one way, so a long input fails
 * fast. (The pattern this replaced nested its repetitions and took seconds,
 * blocking the server, on some addresses that isEmail accepts; it also
 * refused domain endings longer than three letters, such as .online.)
 * Routes still run express-validator's isEmail first.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const EMAIL_MAX = 254;

const isEmailShape = (value) =>
  typeof value === 'string' && value.length <= EMAIL_MAX && EMAIL_PATTERN.test(value);

module.exports = { EMAIL_PATTERN, EMAIL_MAX, isEmailShape };
