import { describe, it, expect } from 'vitest';
import {
  amountSchema,
  counterOfferSchema,
  emailSchema,
  phoneSchema,
  requiredString,
  searchFiltersSchema,
} from './validation';

// Pins the user-facing behaviour across the zod 3 -> 4 upgrade.
const firstMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : r.error!.issues[0].message;

describe('validation schemas', () => {
  it('amount: coerces strings, keeps its own messages', () => {
    expect(amountSchema.parse('1500')).toBe(1500);
    expect(firstMessage(amountSchema.safeParse('abc'))).toBe('Enter a valid number');
    expect(firstMessage(amountSchema.safeParse('-5'))).toBe('Amount must be greater than zero');
  });

  it('phone and email keep their messages', () => {
    expect(phoneSchema.safeParse('0712345678').success).toBe(true);
    expect(phoneSchema.safeParse('+254112345678').success).toBe(true);
    expect(firstMessage(phoneSchema.safeParse('0712 345'))).toMatch(/valid Kenyan phone/);
    expect(firstMessage(emailSchema.safeParse('x@'))).toBe('Enter a valid email address');
  });

  it('requiredString rejects a value of only spaces', () => {
    expect(firstMessage(requiredString('Reason').safeParse('   '))).toBe('Reason is required');
    expect(requiredString('Reason').parse('  ok  ')).toBe('ok');
  });

  it('counter offer parses to a number', () => {
    const out = counterOfferSchema.parse({ proposedAmount: '200', reason: 'too far' });
    expect(out.proposedAmount).toBe(200);
  });

  it('search filters default urgency', () => {
    expect(searchFiltersSchema.parse({ serviceCategory: 'plumbing' }).urgency).toBe('medium');
  });
});
