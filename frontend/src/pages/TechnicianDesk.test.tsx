import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from '@/lib/axios';
import TechnicianDesk from './TechnicianDesk';
import RatingLabel from '@/components/common/RatingLabel';
import VerifiedBadge from '@/components/common/VerifiedBadge';

vi.mock('@/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const counts = { technicians: 15, withSkill: 3, withLocation: 2, idChecked: 0, idCheckedNearRuiru: 0, radiusKm: 25 };
const check = {
  _id: 'c1', status: 'pending', sentAt: new Date().toISOString(), decidedBy: null,
  technician: { _id: 'u1', name: 'Otieno Ouma', phoneNumber: '0712000111', work: ['Plumbing'], area: 'Ruiru' },
  photos: { front: '/kyc/c1/file/front?t=1', back: '/kyc/c1/file/back?t=2', selfie: '/kyc/c1/file/selfie?t=3' },
};
const person = { _id: 'u2', name: 'Achieng Atieno', phoneNumber: '0712000222', work: [], area: null, id: 'none', source: 'status', missing: ['work', 'area', 'id'] };

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(axios.get).mockImplementation(async (url: string) => {
    if (url.includes('/file/')) return { data: new Blob(['x']) };
    return { data: { data: url.includes('readiness') ? counts : url.includes('launch-list') ? [person] : [check] } };
  });
  vi.mocked(axios.post).mockResolvedValue({ data: { message: 'Sent back.' } });
});

it('opens the photos only when asked, and sends back with a reason', async () => {
  render(<TechnicianDesk />);
  const open = await screen.findByRole('button', { name: 'Open photos' });
  expect(vi.mocked(axios.get).mock.calls.some(([u]) => u.includes('/file/'))).toBe(false);
  fireEvent.click(open);
  expect(await screen.findAllByRole('img')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Send back…' }));
  expect(screen.getByRole('button', { name: 'Send back' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/What should they fix/), { target: { value: 'The back is blurred.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
  await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/kyc/c1/decision', { approve: false, reason: 'The back is blurred.' }, expect.anything()));
});

it('lists what each technician is missing, with a number to tap', async () => {
  render(<TechnicianDesk />);
  fireEvent.click(await screen.findByRole('button', { name: 'Launch list' }));
  expect(await screen.findByRole('listitem', { name: 'Achieng Atieno' })).toHaveTextContent('Missing: Work, Area, ID');
  expect(screen.getByRole('link', { name: 'Call Achieng Atieno' })).toHaveAttribute('href', 'tel:0712000222');
});

it('no stars without reviews, no badge without a check', () => {
  const { container, rerender } = render(<><RatingLabel rating={{ average: 0, count: 0 }} /><VerifiedBadge user={{ kyc: { verified: false } }} /></>);
  expect(container).toHaveTextContent(/^New on DumuWaks$/);
  rerender(<><RatingLabel rating={{ average: 4.5, count: 2 }} /><VerifiedBadge user={{ kyc: { verified: true } }} /></>);
  expect(container).toHaveTextContent('4.5(2 reviews)ID checked');
});
