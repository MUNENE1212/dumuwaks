import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import authReducer from '@/store/slices/authSlice';
import axios from '@/lib/axios';
import JoinSteps from './JoinSteps';
import { shrinkPhoto, type Progress } from '@/services/onboarding.service';
import { nearestTown, TOWNS } from '@/config/towns';

vi.mock('@/lib/axios', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('@/services/onboarding.service', async (real) => ({ ...(await real<object>()), shrinkPhoto: vi.fn() }));

const user = { _id: 'u1', role: 'technician', firstName: 'Otieno', skills: [] };
const none = { email: false, work: false, area: false, id: false, payout: false };
let progress: Progress;

beforeEach(() => {
  vi.clearAllMocks();
  progress = { steps: { ...none }, id: { state: 'none' } };
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(axios.get).mockImplementation(async (url: string) => {
    if (url === '/kyc/me') return { data: { data: progress } };
    if (url === '/auth/me') return { data: { user } };
    return { data: { success: true, data: [] } };
  });
  vi.mocked(axios.put).mockResolvedValue({ data: {} });
  vi.mocked(shrinkPhoto).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
});

const show = (path = '/join') => {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: { user, token: 't', isAuthenticated: true } as never } });
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/join" element={<JoinSteps />} />
          <Route path="/dashboard" element={<p>dashboard</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
};

describe('joining', () => {
  it('saves the work, then opens the next step', async () => {
    show();
    await screen.findByRole('heading', { name: 'What work do you do?' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Plumbing' }));
    fireEvent.change(screen.getByLabelText('Years doing this work'), { target: { value: '3' } });
    vi.mocked(axios.put).mockImplementation(async () => {
      progress = { ...progress, steps: { ...none, work: true } };
      return { data: {} };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'Where do you work?' });
    expect(axios.put).toHaveBeenCalledWith('/users/u1', { skills: [{ name: 'Plumbing', category: 'plumbing', yearsOfExperience: 3 }] }, expect.anything());
  });

  it('keeps what was typed when the connection drops', async () => {
    show();
    await screen.findByRole('heading', { name: 'What work do you do?' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Plumbing' }));
    fireEvent.change(screen.getByLabelText('Years doing this work'), { target: { value: '3' } });
    vi.mocked(axios.put).mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
    expect(screen.getByRole('checkbox', { name: 'Plumbing' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save and continue' })).toBeEnabled();
  });

  it('opens on the step that is missing after coming back', async () => {
    progress.steps.work = true;
    show();
    await screen.findByRole('heading', { name: 'Where do you work?' });
    fireEvent.change(screen.getByLabelText('Nearest town'), { target: { value: 'Ruiru' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(axios.put).toHaveBeenCalledWith('/users/u1', { location: { coordinates: [36.9606, -1.1489], address: 'Ruiru', city: 'Ruiru' } }, expect.anything()));
  });

  it('shows why an ID was sent back, needs all three photos, and sends them', async () => {
    progress = { steps: { ...none, work: true, area: true }, id: { state: 'rejected', reason: 'The back is blurred.' } };
    show();
    await screen.findByRole('heading', { name: 'Send your ID' });
    expect(screen.getByRole('status')).toHaveTextContent('The back is blurred.');
    for (const name of [/Front of your ID/, /Back of your ID/, /photo of your face/]) {
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      fireEvent.change(screen.getByLabelText(name), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
      await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
    }
    vi.mocked(axios.post).mockImplementation(async () => {
      progress = { ...progress, id: { state: 'pending' } };
      return { data: { message: 'ok' } };
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('heading', { name: /ID sent/ });
    expect([...(vi.mocked(axios.post).mock.calls[0][1] as FormData).keys()]).toEqual(['front', 'back', 'selfie']);
  });
});

it('every town is in Kenya, once', () => {
  expect(new Set(TOWNS.map((t) => t.name)).size).toBe(TOWNS.length);
  for (const { at: [lng, lat] } of TOWNS) {
    expect(lng).toBeGreaterThan(33.9);
    expect(lng).toBeLessThan(41.9);
    expect(lat).toBeGreaterThan(-4.7);
    expect(lat).toBeLessThan(5.1);
  }
  expect(nearestTown([36.96, -1.15]).name).toBe('Ruiru');
});
