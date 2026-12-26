import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import axios from '@/lib/axios';
import { renderWithProviders } from '@/test/setup';
import PeopleDesk from './PeopleDesk';
import PersonPage from './PersonPage';

vi.mock('@/lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

const row = {
  _id: 'u1', name: 'Achieng Atieno', role: 'technician', providerTitle: 'Photographer', email: 'a@x.co.ke', phoneNumber: '0712000111',
  status: 'active', emailVerified: false, idChecked: false, area: 'Kisumu', channels: ['whatsapp', 'call'], source: null,
  joined: new Date().toISOString(), lastLogin: null,
};
const view = {
  person: { ...row, firstName: 'Achieng', lastName: 'Atieno', businessName: null, bio: null, city: 'Kisumu', county: null, skills: [],
    contactChannels: { email: false, whatsapp: true, sms: false, call: true }, newsByEmail: false, phoneVerified: false, statusReason: null, invitedBy: null, invited: 0 },
  bookings: [], tickets: [], whatsapp: [], emails: [], notes: [{ _id: 'n1', text: 'Calls after 5', by: 'Sue', createdAt: new Date().toISOString() }], history: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(axios.get).mockImplementation(async (url: string) =>
    url === '/people' ? { data: { data: { rows: [row], total: 1, page: 1, pages: 1 } } } : { data: { data: view } }
  );
  vi.mocked(axios.patch).mockResolvedValue({ data: { message: 'Saved.' } });
  vi.mocked(axios.post).mockResolvedValue({ data: { message: 'Sent to Achieng.', data: { _id: 'u2' } } });
});

it('finds people and shows how they want to be reached', async () => {
  renderWithProviders(<PeopleDesk />);
  expect(await screen.findByText('Achieng Atieno')).toBeInTheDocument();
  expect(screen.getByText(/Photographer · Kisumu/)).toBeInTheDocument();
  expect(screen.getByText('WhatsApp · Call')).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText(/name, email or phone/i), { target: { value: '0712 000 111' } });
  fireEvent.click(screen.getByRole('button', { name: /find/i }));
  await waitFor(() => expect(axios.get).toHaveBeenLastCalledWith('/people', expect.objectContaining({ params: expect.objectContaining({ q: '0712 000 111' }) })));
});

it('makes an account for a provider who phoned in', async () => {
  renderWithProviders(<PeopleDesk />);
  fireEvent.click(await screen.findByRole('button', { name: /make an account/i }));
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Otieno' } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Ouma' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'o@x.co.ke' } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0733000111' } });
  fireEvent.click(screen.getByRole('button', { name: 'Fundi' }));
  fireEvent.click(screen.getByRole('button', { name: /make the account/i }));
  await waitFor(() =>
    expect(axios.post).toHaveBeenCalledWith('/people', expect.objectContaining({ role: 'technician', firstName: 'Otieno', providerTitle: 'fundi' }), expect.anything())
  );
});

it('a person page: only their chosen channels to reach them, notes, and saving a change', async () => {
  renderWithProviders(
    <Routes>
      <Route path="/people/:id" element={<PersonPage />} />
    </Routes>,
    { route: '/people/u1' }
  );
  expect(await screen.findByRole('heading', { name: 'Achieng Atieno' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /whatsapp/i })).toHaveAttribute('href', 'https://wa.me/254712000111');
  expect(screen.getByText('Calls after 5')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0722000222' } });
  fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/people/u1', { phoneNumber: '0722000222' }, expect.anything()));
});
