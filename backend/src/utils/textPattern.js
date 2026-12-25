/**
 * Search text from a request, made safe to use as a MongoDB $regex: matched
 * literally (every pattern character escaped), only if it is a string, and
 * cut to a sane length. Returns '' when there is nothing to search for.
 */
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const textPattern = (value, max = 100) =>
  (typeof value === 'string' ? escapeRegex(value.trim().slice(0, max)) : '');

module.exports = { textPattern, escapeRegex };
