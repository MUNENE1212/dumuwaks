import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/setup';
import MessageInput from './MessageInput';

describe('MessageInput', () => {
  it('keeps the draft when the message is refused, and clears it once it goes', async () => {
    const onSend = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderWithProviders(<MessageInput onSend={onSend} />);
    const box = screen.getByPlaceholderText('Type a message...');
    await userEvent.type(box, 'Nitakuja kesho saa tatu{enter}');
    expect(onSend).toHaveBeenCalledWith({ text: 'Nitakuja kesho saa tatu', type: 'text' });
    expect(box).toHaveValue('Nitakuja kesho saa tatu');
    await userEvent.type(box, '{enter}');
    expect(box).toHaveValue('');
  });
});
