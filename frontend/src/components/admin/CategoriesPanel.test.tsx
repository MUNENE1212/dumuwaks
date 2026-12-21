import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CategoriesPanel from './CategoriesPanel';
import axios from '@/lib/axios';

vi.mock('@/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
const c = (o: object) => ({ _id: 'x', slug: 'x', displayName: 'X', isActive: true, waiting: false, suggestedBy: null, sortOrder: null, technicians: 0, ...o });

beforeEach(() => {
  vi.mocked(axios.get).mockResolvedValue({ data: { data: [c({ _id: 'new', displayName: 'Beehives', isActive: false, waiting: true, suggestedBy: 'Otieno Ouma', technicians: 1 }), c({ _id: 'dj', displayName: 'DJs' })] } });
  vi.mocked(axios.patch).mockResolvedValue({ data: { message: 'saved' } });
});

it('shows what is waiting, and shows or hides with one tap', async () => {
  render(<CategoriesPanel />);
  const waiting = await screen.findByRole('listitem', { name: 'Beehives' });
  expect(waiting).toHaveTextContent('New, added by Otieno Ouma');
  fireEvent.click(within(waiting).getByRole('button', { name: 'Show' }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/admin/categories/new', { isActive: true }, { quietErrors: true }));
  await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'DJs' })).getByRole('button', { name: 'Hide' })).toBeEnabled());
  fireEvent.click(within(screen.getByRole('listitem', { name: 'DJs' })).getByRole('button', { name: 'Hide' }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/admin/categories/dj', { isActive: false }, { quietErrors: true }));
});
