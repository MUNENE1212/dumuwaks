import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EmailNewsCard from './EmailNewsCard';
import { getNotificationPreferences, updateNotificationPreferences } from '@/services/notification.service';

vi.mock('@/services/notification.service', () => ({
  getNotificationPreferences: vi.fn(),
  updateNotificationPreferences: vi.fn(),
}));

const toggle = () => screen.getByRole('switch', { name: 'Email news' });

describe('EmailNewsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is off unless the server says the person opted in', async () => {
    vi.mocked(getNotificationPreferences).mockResolvedValue({ preferences: {} });
    render(<EmailNewsCard />);
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).not.toBeChecked();
  });

  it('saves a change, and puts the switch back when saving fails', async () => {
    vi.mocked(getNotificationPreferences).mockResolvedValue({ preferences: { emailMarketing: true } });
    render(<EmailNewsCard />);
    await waitFor(() => expect(toggle()).toBeChecked());
    vi.mocked(updateNotificationPreferences).mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(toggle());
    expect(updateNotificationPreferences).toHaveBeenCalledWith({ emailMarketing: false });
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).toBeChecked();
  });

  it('says so when the choice could not be loaded, instead of showing "off"', async () => {
    vi.mocked(getNotificationPreferences).mockRejectedValue(new Error('offline'));
    render(<EmailNewsCard />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
    expect(toggle()).toBeDisabled();
  });
});
