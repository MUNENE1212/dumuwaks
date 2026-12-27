/** How to reach you: choosing WhatsApp offers the one tap that lets 0799 reach you. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/setup';
import ContactChannelsCard from './ContactChannelsCard';

const prefs = { getNotificationPreferences: vi.fn(), updateNotificationPreferences: vi.fn() };
vi.mock('@/services/notification.service', () => ({
  getNotificationPreferences: (...a: unknown[]) => prefs.getNotificationPreferences(...a),
  updateNotificationPreferences: (...a: unknown[]) => prefs.updateNotificationPreferences(...a),
}));

describe('ContactChannelsCard', () => {
  beforeEach(() => {
    prefs.getNotificationPreferences.mockResolvedValue({ preferences: { contactChannels: { email: true, whatsapp: false, sms: true, call: true } } });
    prefs.updateNotificationPreferences.mockResolvedValue({});
  });

  it('shows "say hi" only once WhatsApp is chosen, with a link that names DumuWaks and carries no personal data', async () => {
    render(<ContactChannelsCard />);
    const wa = await screen.findByLabelText('WhatsApp');
    await waitFor(() => expect(wa).not.toBeDisabled());
    expect(screen.queryByText('say hi to us on WhatsApp')).not.toBeInTheDocument();
    fireEvent.click(wa);
    const link = await screen.findByRole('link', { name: 'say hi to us on WhatsApp' });
    const text = decodeURIComponent(new URL(link.getAttribute('href')!).searchParams.get('text')!);
    expect(text).toBe('DumuWaks: Hi, you can reach me here on WhatsApp (ref DW-HI-SETTINGS)');
    expect(prefs.updateNotificationPreferences).toHaveBeenCalledWith({ contactChannels: { whatsapp: true } });
  });
});
