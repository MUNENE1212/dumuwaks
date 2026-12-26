import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter } from 'react-router-dom';
import authReducer, { AuthState } from '@/store/slices/authSlice';
import Register from './Register';

const authState = (over: Partial<AuthState> = {}): AuthState => ({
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

const renderRegister = (auth: AuthState) => {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth } });
  render(
    <Provider store={store}>
      <MemoryRouter>
        <Register />
      </MemoryRouter>
    </Provider>
  );
  return store;
};

describe('Register — an account that already exists', () => {
  it('offers the way in instead of a dead end', () => {
    renderRegister(
      authState({ error: 'An account with this email or phone number already exists.', errorCode: 'ALREADY_REGISTERED' })
    );

    const help = screen.getByTestId('already-registered-help');
    expect(help).toHaveTextContent(/log in to your account/i);
    expect(screen.getByRole('link', { name: /whatsapp us/i })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/wa\.me\/\d+\?text=DumuWaks%3A%20I%20cannot%20get%20into%20my%20account%20I%20already%20have%20an%20account%20\(ref%20DW-LOGIN-REG\)$/)
    );
  });

  it('clears the error when the person follows the log-in link', () => {
    const store = renderRegister(authState({ error: 'exists', errorCode: 'ALREADY_REGISTERED' }));

    fireEvent.click(screen.getByRole('link', { name: /log in to your account/i }));

    expect(store.getState().auth.error).toBeNull();
    expect(store.getState().auth.errorCode).toBeNull();
  });

  it('shows no help for other errors', () => {
    renderRegister(authState({ error: 'Registration failed. Please try again.', errorCode: null }));

    expect(screen.queryByTestId('already-registered-help')).toBeNull();
  });
});

describe('Register — news by email', () => {
  it('starts unticked: consent is never assumed', () => {
    renderRegister(authState());
    expect(screen.getByRole('checkbox', { name: /send me news about new work and offers/i })).not.toBeChecked();
  });

  it('asks how to reach them: any or all, all ticked until they choose', () => {
    renderRegister(authState());
    for (const ch of ['WhatsApp', 'Phone call', 'SMS', 'Email']) {
      expect(screen.getByRole('checkbox', { name: `Reach me by ${ch}` })).toBeChecked();
    }
  });
});
