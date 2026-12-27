import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/setup';
import Inbox from './Inbox';
import * as svc from '@/services/inbox.service';

vi.mock('@/services/inbox.service', async (orig) => {
  const actual = await orig<typeof import('@/services/inbox.service')>();
  return {
    ...actual,
    mailboxes: vi.fn(),
    listMessages: vi.fn(),
    readMessage: vi.fn(),
    sendMail: vi.fn(),
    moveMessage: vi.fn(),
    ticketFromMessage: vi.fn(),
    flagMessage: vi.fn(),
  };
});
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const m = vi.mocked(svc);

const message: svc.Message = {
  uid: 7, size: 900, from: { name: 'Wanjiru', email: 'wanjiru@example.com' }, replyTo: [], to: [{ name: '', email: 'support@dumuwaks.co.ke' }], cc: [],
  subject: 'Booking help', date: 'Fri, 25 Dec 2026 10:00:00 +0300', messageId: '<abc@example.com>', references: [], seen: true,
  text: 'Habari, my fundi did not come.', attachments: [], person: { _id: 'u1', name: 'Wanjiru K', role: 'customer' },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.mailboxes.mockResolvedValue([
    { local: 'support', address: 'support@dumuwaks.co.ke', unseen: 1, folders: [{ name: 'INBOX', messages: 1, unseen: 1 }] },
    { local: 'sue', address: 'sue@dumuwaks.co.ke', unseen: 0, folders: [{ name: 'INBOX', messages: 0, unseen: 0 }] },
  ]);
  m.listMessages.mockResolvedValue({
    total: 1, page: 1, pages: 1,
    messages: [{ uid: 7, from: message.from, to: message.to, subject: 'Booking help', date: '2026-12-25T07:00:00Z', size: 900, seen: false, flagged: false, answered: false }],
  });
  m.readMessage.mockResolvedValue(message);
  m.sendMail.mockResolvedValue('Sent');
  m.ticketFromMessage.mockResolvedValue({ message: 'Ticket TKT-1 made', ticketNumber: 'TKT-1' });
});

it('lists every mailbox the person may open, with unread mail', async () => {
  renderWithProviders(<Inbox />);
  expect(await screen.findByTitle('support@dumuwaks.co.ke')).toBeInTheDocument();
  expect(screen.getByTitle('sue@dumuwaks.co.ke')).toBeInTheDocument();
  expect(await screen.findByText('Booking help')).toBeInTheDocument();
  expect(screen.getByLabelText('Unread')).toBeInTheDocument();
});

it('opens an email as text, links the account, and replies in the same thread', async () => {
  renderWithProviders(<Inbox />);
  fireEvent.click(await screen.findByText('Booking help'));
  expect(await screen.findByText('Habari, my fundi did not come.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Wanjiru K/ })).toHaveAttribute('href', '/people/u1');
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
  expect(screen.getByLabelText('To')).toHaveValue('wanjiru@example.com');
  expect(screen.getByLabelText('Subject')).toHaveValue('Re: Booking help');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(m.sendMail).toHaveBeenCalledWith('support', expect.objectContaining({ to: ['wanjiru@example.com'], inReplyTo: '<abc@example.com>', replyTo: { folder: 'INBOX', uid: 7 } }))
  );
});

it('makes a ticket from an email', async () => {
  renderWithProviders(<Inbox />);
  fireEvent.click(await screen.findByText('Booking help'));
  fireEvent.click(await screen.findByRole('button', { name: /make a ticket/i }));
  await waitFor(() => expect(m.ticketFromMessage).toHaveBeenCalledWith('support', 'INBOX', 7));
});

it('says plainly when the inbox is not installed', async () => {
  m.mailboxes.mockRejectedValue(new svc.InboxApiError('The inbox is not installed on the mail server yet.', 'NOT_INSTALLED'));
  renderWithProviders(<Inbox />);
  expect(await screen.findByText(/not installed/)).toBeInTheDocument();
});

it('a new email can go out from any mailbox the person holds', async () => {
  renderWithProviders(<Inbox />);
  fireEvent.click(await screen.findByRole('button', { name: /New email/ }));
  const from = screen.getByLabelText('From');
  expect(from).toHaveValue('support');
  fireEvent.change(from, { target: { value: 'sue' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: 'amina@example.com' } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Hello' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hi Amina' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(m.sendMail).toHaveBeenCalledWith('sue', expect.objectContaining({ to: ['amina@example.com'], subject: 'Hello' })));
});
