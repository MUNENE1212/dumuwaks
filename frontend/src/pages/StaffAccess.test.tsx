import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import authReducer, { AuthState, homeFor } from '@/store/slices/authSlice';
import ProtectedRoute from '@/components/ProtectedRoute';
import Login from './Login';
import axios from '@/lib/axios';
import { assignTicket, updateTicketStatus, closeTicket } from '@/services/support.service';

vi.mock('@/lib/axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
const ax = axios as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'delete', Mock>;

const auth = (over: Partial<AuthState> = {}): AuthState => ({
  user: null,
  token: null,
  refreshToken: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,
  errorCode: null,
  verificationEmailSent: null,
  ...over,
});
type U = NonNullable<AuthState['user']>;

const renderAt = (path: string, state: AuthState) => {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: state } });
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/setup-2fa" element={<p>setup page</p>} />
            <Route path="/dashboard" element={<p>member dashboard</p>} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
            <Route path="/admin" element={<p>admin page</p>} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['support', 'admin']} />}>
            <Route path="/support-dashboard" element={<p>support desk</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  return store;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('where each role lands', () => {
  it('admin with 2FA → /admin, admin without → /setup-2fa, support → desk, others → dashboard', () => {
    expect(homeFor({ role: 'admin', twoFactorEnabled: true })).toBe('/admin');
    expect(homeFor({ role: 'admin', twoFactorEnabled: false })).toBe('/setup-2fa');
    expect(homeFor({ role: 'support' })).toBe('/support-dashboard');
    expect(homeFor({ role: 'technician' })).toBe('/dashboard');
    expect(homeFor(null)).toBe('/dashboard');
  });
});

describe('route gates', () => {
  it('sends an admin without 2FA to the setup page from anywhere', () => {
    renderAt('/admin', auth({ isAuthenticated: true, user: { role: 'admin', twoFactorEnabled: false } as U }));
    expect(screen.getByText('setup page')).toBeInTheDocument();
  });

  it('lets an admin with 2FA into the admin page', () => {
    renderAt('/admin', auth({ isAuthenticated: true, user: { role: 'admin', twoFactorEnabled: true } as U }));
    expect(screen.getByText('admin page')).toBeInTheDocument();
  });

  it('keeps support out of the admin page and lets them into the desk', () => {
    renderAt('/admin', auth({ isAuthenticated: true, user: { role: 'support' } as U }));
    expect(screen.queryByText('admin page')).not.toBeInTheDocument();
  });

  it('lets support into the support desk', () => {
    renderAt('/support-dashboard', auth({ isAuthenticated: true, user: { role: 'support' } as U }));
    expect(screen.getByText('support desk')).toBeInTheDocument();
  });

  it('keeps a technician out of the support desk', () => {
    renderAt('/support-dashboard', auth({ isAuthenticated: true, user: { role: 'technician' } as U }));
    expect(screen.getByText('member dashboard')).toBeInTheDocument();
  });
});

describe('login with 2FA', () => {
  it('asks for the code, then lands an admin on /admin', async () => {
    ax.post.mockResolvedValueOnce({ data: { success: true, requires2FA: true, tempToken: 'tmp' } });
    ax.post.mockResolvedValueOnce({ data: { success: true, token: 't', user: { role: 'admin', twoFactorEnabled: true } } });
    const store = renderAt('/login', auth());
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'admin@dumuwaks.co.ke' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'whatever1' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in|log in/i }));
    const codeInput = await screen.findByLabelText(/6-digit code/i);
    expect(store.getState().auth.isAuthenticated).toBe(false);
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(await screen.findByText('admin page')).toBeInTheDocument();
    expect(ax.post).toHaveBeenLastCalledWith('/auth/verify-2fa', { tempToken: 'tmp', code: '123456' });
  });
});

describe('support desk calls use the methods the API has', () => {
  it('assign, status and close are PUT', async () => {
    ax.put.mockResolvedValue({ data: { data: {} } });
    await assignTicket('t1', 'a1');
    await updateTicketStatus('t1', 'in_progress');
    await closeTicket('t1', 'done', 'solved');
    expect(ax.put.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      '/support/tickets/t1/assign',
      '/support/tickets/t1/status',
      '/support/tickets/t1/close',
    ]);
    expect(ax.patch).not.toHaveBeenCalled();
  });
});
