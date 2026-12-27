/** OutreachPanel: write, check, test and send an email to a group. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/setup';
import OutreachPanel from './OutreachPanel';

const svc = {
  listOutreach: vi.fn(),
  planOutreach: vi.fn(),
  startOutreach: vi.fn(),
  createOutreach: vi.fn(),
  proofOutreach: vi.fn(),
};
vi.mock('@/services/outreach.service', () => ({
  listOutreach: (...a: unknown[]) => svc.listOutreach(...a),
  planOutreach: (...a: unknown[]) => svc.planOutreach(...a),
  startOutreach: (...a: unknown[]) => svc.startOutreach(...a),
  createOutreach: (...a: unknown[]) => svc.createOutreach(...a),
  proofOutreach: (...a: unknown[]) => svc.proofOutreach(...a),
  updateOutreach: vi.fn(),
  deleteOutreach: vi.fn(),
  pauseOutreach: vi.fn(),
  cancelOutreach: vi.fn(),
}));

const draft = {
  _id: 'o1',
  title: 'January news',
  kind: 'marketing',
  audience: { roles: ['customer'] },
  subject: 'New',
  heading: 'New',
  body: 'Hi',
  status: 'draft',
  createdAt: '2027-01-10T08:00:00Z',
  problem: null,
  progress: { sent: 0, refused: 0, unknown: 0, claimed: 0 },
};
const rules = { dailyCap: 40, secondsApart: 20, hours: '8:00-18:00' };

describe('OutreachPanel', () => {
  beforeEach(() => Object.values(svc).forEach((f) => f.mockReset()));

  it('shows who would get it, why others would not, and sends only with a 6-digit code', async () => {
    svc.listOutreach.mockResolvedValue({ items: [draft], rules });
    svc.planOutreach.mockResolvedValue({
      report: { total: 45, toSend: { customer: 45 }, skipped: { not_opted_in: 12 } },
      problem: null,
      preview: { subject: 'New', html: '<p>Hi</p>', text: 'Hi' },
    });
    svc.startOutreach.mockResolvedValue('Sending to 45 people, at most 40 a day.');
    render(<OutreachPanel />);
    fireEvent.click(await screen.findByText('January news'));
    await waitFor(() => expect(screen.getByText('45')).toBeInTheDocument());
    expect(screen.getByText(/about 2 days at 40 a day/)).toBeInTheDocument();
    expect(screen.getByText('did not ask for news')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send to 45 people' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Code from your authenticator app'), { target: { value: '12a3456' } });
    expect(send).not.toBeDisabled();
    fireEvent.click(send);
    await waitFor(() => expect(svc.startOutreach).toHaveBeenCalledWith('o1', '123456'));
  });

  it('opens an empty editor for a new message', async () => {
    svc.listOutreach.mockResolvedValue({ items: [], rules });
    render(<OutreachPanel />);
    await screen.findByText(/Nothing written yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New message' }));
    expect(screen.getByText('New message', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByLabelText('Button link (optional)')).toBeInTheDocument();
  });

  it('targets providers by kind of work, place and a step still to do', async () => {
    svc.listOutreach.mockResolvedValue({ items: [], rules });
    svc.createOutreach.mockResolvedValue({ ...draft, _id: 'o2' });
    render(<OutreachPanel />);
    await screen.findByText(/Nothing written yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Plumbing' }));
    fireEvent.change(screen.getByPlaceholderText('Kisumu, Nakuru'), { target: { value: 'Kisumu, Nakuru' } });
    fireEvent.click(screen.getByLabelText('Add a payout number'));
    fireEvent.change(screen.getByLabelText('Name (only you see it)'), { target: { value: 'Payout reminder' } });
    fireEvent.change(screen.getByLabelText('Subject line'), { target: { value: 'Add your payout number' } });
    fireEvent.change(screen.getByLabelText('Heading inside the email'), { target: { value: 'One step left' } });
    fireEvent.change(screen.getByLabelText(/^Message \(/), { target: { value: 'Hi {first name}' } });
    fireEvent.submit(screen.getByLabelText('Subject line').closest('form')!);
    await waitFor(() =>
      expect(svc.createOutreach).toHaveBeenCalledWith(
        expect.objectContaining({ audience: expect.objectContaining({ categories: ['plumbing'], places: ['Kisumu', 'Nakuru'], missing: ['payout'] }) })
      )
    );
  });

  it('WhatsApp: no subject or button, service only, and saved with its channel', async () => {
    svc.listOutreach.mockResolvedValue({ items: [], rules });
    svc.createOutreach.mockResolvedValue({ ...draft, _id: 'o3', channel: 'whatsapp' });
    render(<OutreachPanel />);
    await screen.findByText(/Nothing written yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New message' }));
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'marketing' } });
    fireEvent.change(screen.getByLabelText('Sent by'), { target: { value: 'whatsapp' } });
    expect(screen.queryByLabelText('Subject line')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Button link (optional)')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Kind')).toBeDisabled();
    expect(screen.getByLabelText('Kind')).toHaveValue('service');
    expect(screen.getByText(/never after STOP/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name (only you see it)'), { target: { value: 'Finish your profile' } });
    fireEvent.change(screen.getByLabelText(/^Message \(/), { target: { value: 'Hi {first name}, finish your profile' } });
    expect(screen.getByLabelText(/^Message \(36 of 1000\)/)).toBeInTheDocument();
    fireEvent.submit(screen.getByLabelText('Sent by').closest('form')!);
    await waitFor(() =>
      expect(svc.createOutreach).toHaveBeenCalledWith(expect.objectContaining({ channel: 'whatsapp', kind: 'service', subject: '', heading: '' }))
    );
  });

  it('WhatsApp: shows what 0799 would do and the exact text; no test send', async () => {
    const wa = { ...draft, kind: 'service', channel: 'whatsapp', title: 'Finish your profile', subject: '', heading: '', progress: { sent: 0 } };
    svc.listOutreach.mockResolvedValue({ items: [wa], rules });
    svc.planOutreach.mockResolvedValue({
      report: { total: 15, toSend: { technician: 15 }, skipped: { whatsapp_off: 2 } },
      problem: null,
      preview: { text: '*DumuWaks*\nHi Amina, finish your profile\n\nReply STOP to stop these messages.' },
      line: { total: 15, eligible: 3, excluded: [{ reason: 'cold', count: 12, why: 'They have not written to us recently and never opted in.' }] },
    });
    render(<OutreachPanel />);
    fireEvent.click(await screen.findByText('Finish your profile'));
    await waitFor(() => expect(screen.getByText('3')).toBeInTheDocument());
    expect(screen.getByText(/of 15 people with a usable number may get it from 0799 now/)).toBeInTheDocument();
    expect(screen.getByText('They have not written to us recently and never opted in.')).toBeInTheDocument();
    expect(screen.getByText('chose not to get WhatsApp')).toBeInTheDocument();
    expect(screen.getByText(/Reply STOP to stop these messages/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send me a test' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hand to 0799 for up to 3 people' })).toBeDisabled();
  });

  it('says when a channel is not connected, and offers no send', async () => {
    const sms = { ...draft, kind: 'service', channel: 'sms', title: 'SMS note', channelDown: 'SMS is not connected yet: choose a provider (SMS_PROVIDER) and add its settings' };
    svc.listOutreach.mockResolvedValue({ items: [sms], rules });
    svc.planOutreach.mockResolvedValue({ report: { total: 5, toSend: {}, skipped: {} }, problem: null, preview: { text: 'DumuWaks: Hi' } });
    render(<OutreachPanel />);
    fireEvent.click(await screen.findByText('SMS note'));
    expect(await screen.findByText(/SMS is not connected yet/)).toBeInTheDocument();
    await waitFor(() => expect(svc.planOutreach).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /by SMS/ })).not.toBeInTheDocument();
  });
});
