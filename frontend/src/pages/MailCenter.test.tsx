import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter } from 'react-router-dom';
import authReducer, { AuthState } from '@/store/slices/authSlice';
import MailCenter from './MailCenter';
import mailService, { MailHealth, MailLogEntry } from '@/services/mail.service';

vi.mock('@/services/mail.service', async (orig) => {
  const actual = await orig<typeof import('@/services/mail.service')>();
  return {
    ...actual,
    default: { log: vi.fn(), resend: vi.fn(), health: vi.fn(), recheck: vi.fn(), test: vi.fn() },
  };
});
vi.mock('@/components/mail/Inbox', () => ({ default: () => <p>inbox here</p> }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const svc = vi.mocked(mailService);

const row = (over: Partial<MailLogEntry> = {}): MailLogEntry => ({
  _id: 'r1',
  kind: 'verification',
  to: 'amina@example.com',
  status: 'sent',
  createdAt: '2026-12-09T08:00:00.000Z',
  user: { _id: 'u1', firstName: 'Amina', lastName: 'W', role: 'customer', isEmailVerified: false },
  ...over,
});

const health: MailHealth = {
  state: 'auth_failed',
  lastSuccessAt: null,
  lastFailure: { state: 'auth_failed', code: 'EAUTH', responseCode: 535, at: '2026-12-09T08:00:00.000Z', during: 'verify' },
  transport: { host: 'smtp-relay.example', port: 587, from: 'noreply@dumuwaks.co.ke', fromName: 'DumuWaks' },
  last24h: { sent: 2, failed: 5, failures: { auth_failed: 5 } },
  dns: {
    domain: 'dumuwaks.co.ke',
    spf: { verdict: 'missing' },
    dkim: { verdict: 'missing', selector: 'mail' },
    dmarc: { verdict: 'missing' },
    mx: { verdict: 'ok', hosts: ['0 dumuwaks.co.ke'] },
  },
};

const renderAs = (role: string, tab = 'Sent by the platform') => {
  const auth: AuthState = {
    user: { role } as NonNullable<AuthState['user']>,
    token: 't',
    refreshToken: null,
    isAuthenticated: true,
    isLoading: false,
    error: null,
    errorCode: null,
    verificationEmailSent: null,
  };
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth } });
  const out = render(
    <Provider store={store}>
      <MemoryRouter>
        <MailCenter />
      </MemoryRouter>
    </Provider>
  );
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }));
  return out;
};

beforeEach(() => {
  vi.clearAllMocks();
  svc.log.mockResolvedValue({ data: [row()], total: 1, page: 1, pages: 1 });
  svc.health.mockResolvedValue(health);
});

describe('Mail page', () => {
  it('opens on the inbox', () => {
    renderAs('support', '');
    expect(screen.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('inbox here')).toBeInTheDocument();
  });

  it('customer care sees sent mail but no Health tab', async () => {
    renderAs('support');
    expect(await screen.findByText(/amina@example.com/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Inbox' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Health' })).toBeNull();
    expect(svc.health).not.toHaveBeenCalled();
  });

  it('resends a verification link for an unverified user and says so', async () => {
    svc.resend.mockResolvedValue('Verification link sent');
    renderAs('support');
    fireEvent.click(await screen.findByRole('button', { name: /resend verify link/i }));
    await waitFor(() => expect(svc.resend).toHaveBeenCalledWith('u1', 'verification'));
    expect(await screen.findByRole('status')).toHaveTextContent('Verification link sent');
  });

  it('offers no verify link once the address is verified', async () => {
    svc.log.mockResolvedValue({ data: [row({ user: { _id: 'u1', role: 'customer', isEmailVerified: true } })], total: 1, page: 1, pages: 1 });
    renderAs('support');
    await screen.findByText(/amina@example.com/);
    expect(screen.queryByRole('button', { name: /resend verify link/i })).toBeNull();
    expect(screen.getByRole('button', { name: /send reset link/i })).toBeInTheDocument();
  });

  it('customer care gets no buttons on staff accounts; admin does', async () => {
    svc.log.mockResolvedValue({ data: [row({ user: { _id: 's1', role: 'support', isEmailVerified: true } })], total: 1, page: 1, pages: 1 });
    const { unmount } = renderAs('support');
    await screen.findByText(/amina@example.com/);
    expect(screen.queryByRole('button', { name: /send reset link/i })).toBeNull();
    unmount();
    renderAs('admin');
    expect(await screen.findByRole('button', { name: /send reset link/i })).toBeInTheDocument();
  });

  it('shows why a send failed in plain words', async () => {
    svc.log.mockResolvedValue({ data: [row({ status: 'failed', failure: 'auth_failed', errorCode: 'EAUTH 535' })], total: 1, page: 1, pages: 1 });
    renderAs('support');
    expect(await screen.findByText(/failed: the mail server refused our login/i)).toBeInTheDocument();
  });

  it('searches by address from the first page', async () => {
    renderAs('support');
    await screen.findByText(/amina@example.com/);
    fireEvent.change(screen.getByLabelText(/search by email address/i), { target: { value: ' amina@ ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(svc.log).toHaveBeenLastCalledWith({ q: 'amina@', status: '', kind: '', page: 1 }));
  });
});

describe('Health (admin)', () => {
  it('shows the state, last failure, 24 h counts and each DNS record', async () => {
    renderAs('admin');
    fireEvent.click(await screen.findByRole('tab', { name: 'Health' }));
    const panel = await screen.findByRole('region', { name: 'Mail health' });
    expect(within(panel).getByText('The mail server refused our login')).toBeInTheDocument();
    expect(within(panel).getByText(/EAUTH 535/)).toBeInTheDocument();
    expect(within(panel).getByText('2 sent · 5 failed')).toBeInTheDocument();
    expect(within(panel).getAllByText('Missing')).toHaveLength(3);
    expect(within(panel).getByText('0 dumuwaks.co.ke')).toBeInTheDocument();
  });

  it('sends a test and reloads', async () => {
    svc.test.mockResolvedValue('Test sent to me@dumuwaks.co.ke');
    renderAs('admin');
    fireEvent.click(await screen.findByRole('tab', { name: 'Health' }));
    fireEvent.click(await screen.findByRole('button', { name: /send me a test/i }));
    await waitFor(() => expect(svc.test).toHaveBeenCalled());
    await waitFor(() => expect(svc.health).toHaveBeenCalledTimes(2));
  });
});
