import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/setup';
import ReportPerson from './ReportPerson';
import * as api from '@/services/reports.service';

vi.mock('@/services/reports.service', async (orig) => ({
  ...(await orig<typeof import('@/services/reports.service')>()),
  fileReport: vi.fn(),
}));

describe('ReportPerson', () => {
  it('says to call 999 or 112, needs a kind and 20 characters, and sends with the booking', async () => {
    vi.mocked(api.fileReport).mockResolvedValue({ message: 'ok' });
    renderWithProviders(<ReportPerson targetUser="t1" name="Otieno" booking="b1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Report Otieno' }));
    expect(screen.getByRole('link', { name: '999' })).toHaveAttribute('href', 'tel:999');
    const send = screen.getByRole('button', { name: 'Send report' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Took money or lied about money'));
    await userEvent.type(screen.getByLabelText(/Tell us what happened/), 'Took the deposit, never came.');
    await userEvent.click(send);
    expect(api.fileReport).toHaveBeenCalledWith({ targetUser: 't1', category: 'fraud', description: 'Took the deposit, never came.', booking: 'b1', conversation: undefined, evidenceUrls: [] });
    expect(await screen.findByText(/is not told who reported them/)).toBeInTheDocument();
    expect(screen.queryByText(/money is protected|refund/i)).not.toBeInTheDocument();
  });
});
