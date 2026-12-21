import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/setup';
import ManualPayPanel from './ManualPayPanel';
import * as api from '@/services/manualPayments.service';

vi.mock('@/services/manualPayments.service', async (orig) => ({
  ...(await orig<typeof import('@/services/manualPayments.service')>()),
  getManualPay: vi.fn(),
  sendCode: vi.fn(),
}));

const base: api.ManualPayView = {
  enabled: true, status: 'accepted', bookingNumber: 'BK-1001', total: 2500, deposit: 500, received: 0, depositPaid: false,
  due: { purpose: 'deposit', amount: 500, checking: false },
  payTo: { type: 'paybill', number: '123456', name: 'EMEN TECH' }, moved: [], owed: [],
};
const as = (role: string) => ({ preloadedState: { auth: { user: { _id: 'u1', role }, isAuthenticated: true } } as never });

describe('ManualPayPanel', () => {
  beforeEach(() => {
    vi.mocked(api.getManualPay).mockReset();
  });

  it('switched off: no number, and a way to reach us', async () => {
    vi.mocked(api.getManualPay).mockResolvedValue({ ...base, enabled: false, payTo: null });
    renderWithProviders(<ManualPayPanel bookingId="b1" />, as('customer'));
    expect(await screen.findByText(/not open on the site yet/)).toBeInTheDocument();
    expect(screen.queryByText('123456')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have paid' })).not.toBeInTheDocument();
  });

  it('shows where to pay, and sends the code once it is ten characters', async () => {
    vi.mocked(api.getManualPay).mockResolvedValue(base);
    vi.mocked(api.sendCode).mockResolvedValue({ ...base, due: { purpose: 'deposit', amount: 500, checking: true, code: 'QAB1C2D3E4' } });
    renderWithProviders(<ManualPayPanel bookingId="b1" />, as('customer'));
    expect(await screen.findByText('123456')).toBeInTheDocument();
    expect(screen.getByText('BK-1001')).toBeInTheDocument();
    expect(screen.getByText('EMEN TECH')).toBeInTheDocument();
    const pay = screen.getByRole('button', { name: 'I have paid' });
    expect(pay).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/M-Pesa code/), 'qab1c2d3e4');
    await userEvent.click(pay);
    expect(api.sendCode).toHaveBeenCalledWith('b1', 'qab1c2d3e4');
    expect(await screen.findByText('We are checking your payment')).toBeInTheDocument();
  });

  it('a technician is told not to travel before the deposit, and sees no form', async () => {
    vi.mocked(api.getManualPay).mockResolvedValue({ ...base, technicianGets: 2265 });
    renderWithProviders(<ManualPayPanel bookingId="b1" />, as('technician'));
    expect(await screen.findByText(/Do not travel yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have paid' })).not.toBeInTheDocument();
  });
});
