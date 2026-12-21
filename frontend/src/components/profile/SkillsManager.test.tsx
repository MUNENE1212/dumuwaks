import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SkillsManager from './SkillsManager';
import { getCategories, suggestCategory } from '@/services/service.service';

vi.mock('@/services/service.service', () => ({ getCategories: vi.fn(), suggestCategory: vi.fn() }));

beforeEach(() => {
  vi.mocked(getCategories).mockResolvedValue({ success: true, data: [{ slug: 'djs', name: 'DJs' }] } as never);
});
const pick = (value: string) => fireEvent.change(screen.getByLabelText('Kind of work'), { target: { value } });

describe('SkillsManager', () => {
  it('offers the live list, and a newcomer with 0 years can be listed', async () => {
    const onChange = vi.fn();
    render(<SkillsManager skills={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add work' }));
    await screen.findByRole('option', { name: 'DJs' });
    pick('djs');
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Years doing it'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ name: 'DJs', category: 'djs', yearsOfExperience: 0 }]));
  });

  it('adds work that is not listed', async () => {
    vi.mocked(suggestCategory).mockResolvedValue({ slug: 'beehives', displayName: 'Beehives', isActive: false, message: 'Added to your work.' });
    const onChange = vi.fn();
    render(<SkillsManager skills={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add work' }));
    pick('+new');
    fireEvent.change(screen.getByLabelText('What do you do?'), { target: { value: 'Beehives' } });
    fireEvent.change(screen.getByLabelText('Years doing it'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ name: 'Beehives', category: 'beehives', yearsOfExperience: 4 }]));
    expect(screen.getByRole('status')).toHaveTextContent('Save your profile');
  });
});
