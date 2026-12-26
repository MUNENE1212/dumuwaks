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

  it('opens an empty editor for a new email', async () => {
    svc.listOutreach.mockResolvedValue({ items: [], rules });
    render(<OutreachPanel />);
    await screen.findByText(/Nothing written yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New email' }));
    expect(screen.getByText('New email', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByLabelText('Button link (optional)')).toBeInTheDocument();
  });

  it('targets providers by kind of work, place and a step still to do', async () => {
    svc.listOutreach.mockResolvedValue({ items: [], rules });
    svc.createOutreach.mockResolvedValue({ ...draft, _id: 'o2' });
    render(<OutreachPanel />);
    await screen.findByText(/Nothing written yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Plumbing' }));
    fireEvent.change(screen.getByPlaceholderText('Kisumu, Nakuru'), { target: { value: 'Kisumu, Nakuru' } });
    fireEvent.click(screen.getByLabelText('Add a payout number'));
    fireEvent.change(screen.getByLabelText('Name (only you see it)'), { target: { value: 'Payout reminder' } });
    fireEvent.change(screen.getByLabelText('Subject line'), { target: { value: 'Add your payout number' } });
    fireEvent.change(screen.getByLabelText('Heading inside the email'), { target: { value: 'One step left' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hi {first name}' } });
    fireEvent.submit(screen.getByLabelText('Subject line').closest('form')!);
    await waitFor(() =>
      expect(svc.createOutreach).toHaveBeenCalledWith(
        expect.objectContaining({ audience: expect.objectContaining({ categories: ['plumbing'], places: ['Kisumu', 'Nakuru'], missing: ['payout'] }) })
      )
    );
  });
});
