import { z } from 'zod';

/**
 * One password rule for Register and Reset, matching the backend validator
 * (auth.routes.js): 8+ characters with upper, lower, a number and one of @$!%*?&.
 */
export const PASSWORD_SPECIALS = '@$!%*?&';

export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .regex(/[A-Z]/, 'Add a capital letter (A–Z)')
  .regex(/[a-z]/, 'Add a small letter (a–z)')
  .regex(/[0-9]/, 'Add a number (0–9)')
  .regex(/[@$!%*?&]/, `Add one of these symbols: ${PASSWORD_SPECIALS}`)
  .regex(/^[A-Za-z\d@$!%*?&]+$/, `Use only letters, numbers and ${PASSWORD_SPECIALS}`);

/** The checklist shown under a new-password field. */
export const PASSWORD_CHECKS: { label: string; test: (v: string) => boolean }[] = [
  { label: '8 or more characters', test: (v) => v.length >= 8 },
  { label: 'A capital letter', test: (v) => /[A-Z]/.test(v) },
  { label: 'A small letter', test: (v) => /[a-z]/.test(v) },
  { label: 'A number', test: (v) => /[0-9]/.test(v) },
  { label: `A symbol (${PASSWORD_SPECIALS})`, test: (v) => /[@$!%*?&]/.test(v) },
];
