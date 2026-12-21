import { describe, expect, it, vi } from 'vitest';
import { readBookingLink, isBookingLink } from './bookingLink';
import * as api from '@/services/service.service';

vi.mock('@/services/service.service', () => ({
  getCategories: vi.fn(async () => ({ data: [{ _id: 'c1', slug: 'plumbing', name: 'Plumbing', displayName: 'Plumbing', isActive: true }, { _id: 'c2', slug: 'hidden', name: 'Hidden', isActive: false }] })),
  getCategoryServices: vi.fn(async () => ({ data: [{ _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Fix a leak', categoryId: 'plumbing' }] })),
  getCategoryTechnicians: vi.fn(async () => [{ _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', firstName: 'Otieno', priceRange: { min: 1000, max: 2000 } }]),
}));

const read = (q: string) => readBookingLink(new URLSearchParams(q));

describe('booking links', () => {
  it('fills everything real and starts at the first step still missing', async () => {
    const f = await read('category=plumbing&service=aaaaaaaaaaaaaaaaaaaaaaaa&technician=bbbbbbbbbbbbbbbbbbbbbbbb&area=ruiru&src=wa');
    expect(f.step).toBe(3);
    expect(f.service?.name).toBe('Fix a leak');
    expect(f.technician?.firstName).toBe('Otieno');
    expect(f.town?.name).toBe('Ruiru');
    expect(f.src).toBe('wa');
  });

  it('ignores bad values, one by one', async () => {
    expect((await read('category=plumbing&technician=cccccccccccccccccccccccc')).step).toBe(2); // not one of theirs
    expect((await read('category=plumbing&service=nope')).service?.name).toMatch(/describe your job/);
    expect(await read('category=hidden&area=Atlantis&src=evil')).toEqual({ step: 1, town: undefined });
    expect(await read('category=<script>')).toEqual({ step: 1, town: undefined });
    expect(api.getCategories).toHaveBeenCalled();
  });

  it('knows a link when it sees one', () => {
    expect(isBookingLink(new URLSearchParams('src=wa'))).toBe(true);
    expect(isBookingLink(new URLSearchParams('utm=x'))).toBe(false);
  });
});
