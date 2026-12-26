import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from '@/lib/axios';
import BrowsePros from './BrowsePros';

vi.mock('@/lib/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({ options: [{ value: 'photographers', label: 'Photographers' }, { value: 'tutors', label: 'Tutors' }] }),
  categoryLabel: (s: string) => ({ photographers: 'Photographers', tutors: 'Tutors' } as Record<string, string>)[s] || s,
}));

const page = (technicians: object[], p = 1, pages = 1) => ({ data: { data: { technicians, matching: technicians.length, page: p, pages } } });
const pro = {
  _id: 'p1', firstName: 'Achieng', lastName: 'Otieno', providerTitle: 'Photographer',
  skills: [{ name: 'Weddings', category: 'photographers' }], location: { city: 'Kisumu', county: 'Kisumu' },
  verification: { isVerified: true }, publicStats: { jobsCompleted: 3, reviews: 2, averageRating: 4.5 },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(axios.get).mockResolvedValue(page([pro]));
});

const show = (path = '/pros') => render(<MemoryRouter initialEntries={[path]}><BrowsePros /></MemoryRouter>);

it('shows providers to a visitor, each linking to their public page', async () => {
  show();
  const link = await screen.findByRole('link', { name: /achieng otieno/i });
  expect(link).toHaveAttribute('href', '/technicians/p1');
  expect(screen.getByText('Photographer')).toBeInTheDocument();
  expect(screen.getByText('Kisumu')).toBeInTheDocument();
});

it('filters by kind of work and place', async () => {
  show('/pros?category=tutors');
  await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/public/technicians', expect.objectContaining({ params: expect.objectContaining({ serviceCategory: 'tutors' }) })));
  fireEvent.change(screen.getByPlaceholderText(/town or county/i), { target: { value: 'Kisumu' } });
  fireEvent.click(screen.getByRole('button', { name: /search/i }));
  await waitFor(() => expect(axios.get).toHaveBeenLastCalledWith('/public/technicians', expect.objectContaining({ params: expect.objectContaining({ location: 'Kisumu' }) })));
});

it('says so when nobody is listed, and offers to find someone', async () => {
  vi.mocked(axios.get).mockResolvedValue(page([]));
  show();
  expect(await screen.findByText(/nobody listed here yet/i)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /tell us what you need/i })).toHaveAttribute('href', '/booking-flow');
});
