import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import Mailboxes from './Mailboxes';
import mailService, { MailboxState } from '@/services/mail.service';

vi.mock('@/services/mail.service', async (orig) => {
  const actual = await orig<typeof import('@/services/mail.service')>();
  return { ...actual, default: { mailboxes: vi.fn(), mailboxAudit: vi.fn(), mailboxAction: vi.fn() } };
});
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const svc = vi.mocked(mailService);

const settings = {
  incoming: { protocol: 'IMAP', host: 'mail.ementech.co.ke', port: 993, security: 'SSL/TLS' },
  outgoing: { protocol: 'SMTP', host: 'mail.ementech.co.ke', port: 587, security: 'STARTTLS' },
  username: 'The full email address',
};
const STATE: MailboxState = {
  domain: 'dumuwaks.co.ke',
  mailboxes: [
    { address: 'admin@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: false, canResetPassword: true, canDisable: false },
    { address: 'noreply@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: true, canResetPassword: false, canDisable: false },
    { address: 'support@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: false, canResetPassword: true, canDisable: false },
    { address: 'wanjiku@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: false, canResetPassword: true, canDisable: true },
    { address: 'old@dumuwaks.co.ke', disabled: true, canLogin: false, canSend: false, appAccount: false, canResetPassword: true, canDisable: true },
  ],
  aliases: [
    { address: 'hello@dumuwaks.co.ke', targets: ['support@dumuwaks.co.ke'], keepsCopy: false, protected: false },
    { address: 'postmaster@dumuwaks.co.ke', targets: ['admin@dumuwaks.co.ke'], keepsCopy: false, protected: true },
  ],
  queue: { queued: 0, deferred: 0 },
  clientSettings: settings,
};

// Addresses also label the alias checkboxes; the first match is the list row.
// Made per run: no credential-like literal in the repo.
const oneTime = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

const row = (address: string) => screen.getAllByText(address)[0].closest('li') as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  svc.mailboxes.mockResolvedValue(STATE);
  svc.mailboxAudit.mockResolvedValue([]);
});

describe('Mailboxes', () => {
  it('offers only the actions the server allows', async () => {
    render(<Mailboxes />);
    await screen.findAllByText('admin@dumuwaks.co.ke');
    // the platform's own login: no password reset, no disable
    expect(within(row('noreply@dumuwaks.co.ke')).queryByRole('button')).toBeNull();
    expect(within(row('noreply@dumuwaks.co.ke')).getByText('Used by the platform')).toBeInTheDocument();
    // support@ is a person's mailbox: a handover needs a new password
    expect(within(row('support@dumuwaks.co.ke')).getByRole('button', { name: /new password/i })).toBeInTheDocument();
    // admin@ receives postmaster/abuse: reset yes, disable no
    expect(within(row('admin@dumuwaks.co.ke')).getByRole('button', { name: /new password/i })).toBeInTheDocument();
    expect(within(row('admin@dumuwaks.co.ke')).queryByRole('button', { name: /disable/i })).toBeNull();
    expect(within(row('wanjiku@dumuwaks.co.ke')).getByRole('button', { name: /disable/i })).toBeInTheDocument();
    expect(within(row('old@dumuwaks.co.ke')).getByRole('button', { name: /enable/i })).toBeInTheDocument();
    expect(within(row('hello@dumuwaks.co.ke')).getByRole('button', { name: /remove/i })).toBeInTheDocument();
    expect(within(row('postmaster@dumuwaks.co.ke')).queryByRole('button')).toBeNull();
  });

  it('creating a mailbox asks for the code, then shows the password once with the app settings', async () => {
    svc.mailboxAction.mockResolvedValue({
      message: 'Created amina@dumuwaks.co.ke',
      address: 'amina@dumuwaks.co.ke',
      secret: oneTime,
      clientSettings: settings,
    });
    render(<Mailboxes />);
    await screen.findAllByText('admin@dumuwaks.co.ke');
    fireEvent.change(screen.getByPlaceholderText('name'), { target: { value: ' Amina ' } });
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    const dialog = screen.getByRole('dialog', { name: 'Create amina@dumuwaks.co.ke' });
    const confirm = within(dialog).getByRole('button', { name: /confirm/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/code from your authenticator/i), { target: { value: '12a34 56' } });
    expect(confirm).toBeEnabled(); // digits only: "123456"
    fireEvent.click(confirm);

    await waitFor(() => expect(svc.mailboxAction).toHaveBeenCalledWith('add-mailbox', { local: 'amina', totp: '123456', targets: undefined }));
    const panel = await screen.findByRole('region', { name: 'New password' });
    expect(within(panel).getByText(oneTime)).toBeInTheDocument();
    expect(within(panel).getByText(/shown once/i)).toBeInTheDocument();
    expect(within(panel).getByText('mail.ementech.co.ke:993, SSL/TLS')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /passed it on/i }));
    expect(screen.queryByText(oneTime)).toBeNull();
  });

  it('a wrong code is said in the dialog, which stays open and clears the code', async () => {
    svc.mailboxAction.mockRejectedValue({ response: { data: { code: 'BAD_TOTP', message: 'That authenticator code is wrong or expired.' } } });
    render(<Mailboxes />);
    await screen.findAllByText('wanjiku@dumuwaks.co.ke');
    fireEvent.click(within(row('wanjiku@dumuwaks.co.ke')).getByRole('button', { name: /disable/i }));
    const dialog = screen.getByRole('dialog');
    const code = within(dialog).getByLabelText(/code from your authenticator/i);
    fireEvent.change(code, { target: { value: '000000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('wrong or expired');
    expect(code).toHaveValue('');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('an alias needs a name and at least one target mailbox; disabled ones are not offered', async () => {
    svc.mailboxAction.mockResolvedValue({ message: 'sales@dumuwaks.co.ke now forwards to …', address: 'sales@dumuwaks.co.ke' });
    render(<Mailboxes />);
    await screen.findAllByText('admin@dumuwaks.co.ke');
    const save = screen.getByRole('button', { name: /save alias/i });
    fireEvent.change(screen.getByPlaceholderText('sales'), { target: { value: 'sales' } });
    expect(save).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: 'old@dumuwaks.co.ke' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'support@dumuwaks.co.ke' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'wanjiku@dumuwaks.co.ke' }));
    fireEvent.click(save);
    const dialog = screen.getByRole('dialog', { name: 'Create sales@dumuwaks.co.ke' });
    expect(dialog).toHaveTextContent('support@dumuwaks.co.ke, wanjiku@dumuwaks.co.ke');
    fireEvent.change(within(dialog).getByLabelText(/code/i), { target: { value: '654321' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm/i }));
    await waitFor(() =>
      expect(svc.mailboxAction).toHaveBeenCalledWith('add-alias', { local: 'sales', totp: '654321', targets: ['support', 'wanjiku'] })
    );
  });

  it('explains when mailbox control is not installed on the server yet', async () => {
    svc.mailboxes.mockRejectedValue({
      response: { data: { code: 'NOT_INSTALLED', message: 'Mailbox control is not installed on the mail server yet.' } },
    });
    render(<Mailboxes />);
    expect(await screen.findByText('Mailbox control is not switched on yet')).toBeInTheDocument();
    expect(screen.getByText(/not installed on the mail server yet/)).toBeInTheDocument();
  });
});
