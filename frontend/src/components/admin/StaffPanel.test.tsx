import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/setup';
import StaffPanel from './StaffPanel';
import staffService from '@/services/staff.service';

vi.mock('@/services/staff.service', () => ({ default: { list: vi.fn(), change: vi.fn() } }));
vi.mock('@/store/hooks', async (orig) => ({ ...(await orig<object>()), useAppSelector: () => ({ _id: 'me', role: 'admin' }) }));

const person = (o: object) => ({ firstName: 'A', lastName: 'B', role: 'support', roleKnown: true, status: 'active', twoFactorEnabled: false, lastLogin: null, linkPending: false, createdAt: '2026-12-01T00:00:00Z', ...o });
const list = vi.mocked(staffService.list);
const change = vi.mocked(staffService.change);
const row = (email: string) => screen.getByRole('listitem', { name: email });
const labels = (email: string) => within(row(email)).getAllByRole('button').map((b) => b.textContent);

beforeEach(() => {
  list.mockResolvedValue({
    people: [
      person({ _id: 'me', email: 'me@x.ke', role: 'admin', twoFactorEnabled: true }),
      person({ _id: 'cc', email: 'cc@x.ke', twoFactorEnabled: true }),
      person({ _id: 'old', email: 'old@x.ke', role: 'employee', roleKnown: false, status: 'not set' }),
    ],
    history: [{ _id: 'h', action: 'staff.role', result: 'ok', detail: { from: 'support', to: 'admin' }, createdAt: '2026-12-20T00:00:00Z', actor: { firstName: 'Ann' }, target: { firstName: 'Ben' } }],
  } as never);
  change.mockReset();
});

describe('StaffPanel', () => {
  it('offers what each account allows; on your own, only a handover', async () => {
    renderWithProviders(<StaffPanel />);
    await screen.findByText('me@x.ke');
    expect(labels('me@x.ke')).toEqual(['Hand over']);
    expect(labels('cc@x.ke')).toEqual(['New sign-in link', 'Hand over', 'Remove two-step login', 'Change role', 'Deactivate']);
    expect(labels('old@x.ke')).toEqual(['Change role', 'Deactivate']);
    expect(within(row('old@x.ke')).getByText(/Old role “employee”/)).toBeInTheDocument();
    expect(screen.getByText(/Ann changed the role of Ben/)).toBeInTheDocument();
  });

  it('invite needs every detail and a code, then reloads the list', async () => {
    change.mockResolvedValue({ message: 'Account created.', mailed: true });
    renderWithProviders(<StaffPanel />);
    await screen.findByText('me@x.ke');
    fireEvent.click(screen.getByRole('button', { name: 'Invite someone' }));
    const dialog = screen.getByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Invite' });
    const type = (label: string, value: string) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    type('First name', 'Otieno');
    type('Last name', 'Ouma');
    type('Email address', 'o@x.ke');
    type('Phone number', '0712000111');
    expect(go).toBeDisabled();
    type('Code from your authenticator app', '123456');
    fireEvent.click(go);
    await waitFor(() => expect(change).toHaveBeenCalledWith('invite', null, { firstName: 'Otieno', lastName: 'Ouma', email: 'o@x.ke', phoneNumber: '0712000111', role: 'support', totp: '123456' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open and says why when the server refuses', async () => {
    change.mockRejectedValue({ response: { data: { code: 'BAD_TOTP', message: 'That authenticator code is wrong or expired.' } } });
    renderWithProviders(<StaffPanel />);
    await screen.findByText('me@x.ke');
    fireEvent.click(within(row('cc@x.ke')).getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Code from your authenticator app'), { target: { value: '000000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('wrong or expired');
    expect(within(dialog).getByLabelText('Code from your authenticator app')).toHaveValue('');
  });
});
