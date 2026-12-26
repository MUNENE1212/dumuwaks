import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import authReducer, { AuthState } from '@/store/slices/authSlice';
import Register from './Register';
import Login from './Login';
import ToBookingFlow from '@/components/booking/ToBookingFlow';
import Layout from '@/components/layout/Layout';
import { BRAND } from '@/config/brand';
import { renderWithProviders } from '@/test/setup';

// The float tests are about Layout itself; the bars need slices this store lacks.
vi.mock('@/components/layout/Navbar', () => ({ default: () => null }));
vi.mock('@/components/layout/Footer', () => ({ default: () => null }));

vi.mock('@/lib/axios', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { data: [] } }), post: vi.fn(), put: vi.fn() },
}));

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

const withStore = (ui: React.ReactElement, path = '/', state: AuthState = auth()) => {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: state } });
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </Provider>
  );
};

describe('Register', () => {
  it('asks what the person wants before anything else', () => {
    const { container } = withStore(<Register />);
    const form = container.querySelector('form')!;
    const firstField = form.querySelector('fieldset, input, select, textarea')!;
    expect(firstField.tagName).toBe('FIELDSET');
    expect(within(firstField as HTMLElement).getByText('I want to…')).toBeInTheDocument();
    expect(screen.getByLabelText(/hire someone/i)).toBeChecked();
  });

  it('opens on the technician choice from ?role=technician, and the copy follows it', () => {
    withStore(<Register />, '/register?role=technician');
    expect(screen.getByLabelText(/offer my services/i)).toBeChecked();
    expect(screen.getByText(/your m-pesa number/i)).toBeInTheDocument();
    // They pick the word customers see: service provider by default
    expect(screen.getByRole('group', { name: /what should customers call you/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^service provider$/i)).toBeChecked();
  });

  it('switches the button and hint when the role changes', () => {
    withStore(<Register />);
    expect(screen.queryByRole('group', { name: /what should customers call you/i })).toBeNull();
    fireEvent.click(screen.getByLabelText(/offer my services/i));
    expect(screen.getByRole('group', { name: /what should customers call you/i })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /reach you about work/i })).toBeInTheDocument();
  });

  it('lets the browser and password managers fill it in', () => {
    withStore(<Register />);
    expect(screen.getByLabelText(/first name/i)).toHaveAttribute('autocomplete', 'given-name');
    expect(screen.getByLabelText(/last name/i)).toHaveAttribute('autocomplete', 'family-name');
    expect(screen.getByRole('textbox', { name: /^email$/i })).toHaveAttribute('autocomplete', 'email');
    const phone = screen.getByLabelText(/phone number/i);
    expect(phone).toHaveAttribute('autocomplete', 'tel');
    expect(phone).toHaveAttribute('type', 'tel');
    expect(phone).toHaveAttribute('placeholder', '0712 345 678');
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText(/type the password again/i)).toHaveAttribute('autocomplete', 'new-password');
  });

  it('shows the password rules as a live checklist', () => {
    withStore(<Register />);
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'abcdefgh' } });
    const rules = screen.getByRole('list', { name: /password rules/i });
    expect(within(rules).getByText('8 or more characters').parentElement).toHaveTextContent('(done)');
    expect(within(rules).getByText('A capital letter').parentElement).toHaveTextContent('(not yet)');
  });

  it('offers WhatsApp help', () => {
    withStore(<Register />);
    expect(screen.getByRole('link', { name: /whatsapp us/i })).toHaveAttribute('href', expect.stringContaining('wa.me/'));
  });
});

describe('Login', () => {
  it('uses current-password autofill and has no dead "remember me" box', () => {
    withStore(<Login />);
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.queryByText(/remember me/i)).toBeNull();
    expect(screen.getByRole('link', { name: /whatsapp us/i })).toBeInTheDocument();
  });

  it('does not apply the new-password rules to an existing password', async () => {
    withStore(<Login />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'a@example.com' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(screen.queryByText(/at least/i)).toBeNull();
  });
});

describe('one booking route', () => {
  const Where = () => {
    const l = useLocation();
    return <p data-testid="where">{`${l.pathname}${l.search}|${JSON.stringify(l.state)}`}</p>;
  };
  const routes = (
    <Routes>
      <Route path="/booking/create" element={<ToBookingFlow />} />
      <Route path="/book" element={<ToBookingFlow />} />
      <Route path="/booking-flow" element={<Where />} />
    </Routes>
  );

  it('sends /booking/create to /booking-flow and keeps the match state', () => {
    const store = configureStore({ reducer: { auth: authReducer } });
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={[{ pathname: '/booking/create', state: { matchId: 'm1' } }]}>{routes}</MemoryRouter>
      </Provider>
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/booking-flow|{"matchId":"m1"}');
  });

  it('keeps the query string from /book', () => {
    withStore(routes, '/book?service=plumbing');
    expect(screen.getByTestId('where')).toHaveTextContent('/booking-flow?service=plumbing|');
  });
});

describe('WhatsApp float', () => {
  const at = (path: string) =>
    renderWithProviders(
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route path="*" element={<p>page</p>} />
        </Route>
      </Routes>,
      { route: path }
    );

  it('stays off the auth screens, which carry their own help line', () => {
    at('/register');
    expect(screen.queryByRole('button', { name: /chat on whatsapp/i })).toBeNull();
  });

  it('shows on public pages', () => {
    at('/how-it-works');
    expect(screen.getByRole('button', { name: /chat on whatsapp/i })).toBeInTheDocument();
  });
});

describe('Support page contact lines', () => {
  it('uses the real number and address from the brand config', async () => {
    const { default: Support } = await import('./Support');
    renderWithProviders(<Support />, { route: '/support' });
    expect(await screen.findByRole('link', { name: /whatsapp or call/i })).toHaveAttribute('href', expect.stringContaining('wa.me/254799954672'));
    expect(screen.getByRole('link', { name: /email us/i })).toHaveAttribute('href', `mailto:${BRAND.email}`);
    expect(screen.queryByText(/700 000 000|handylink/i)).toBeNull();
  });
});

describe('My Bookings, first visit', () => {
  const state = (role: string) => ({
    auth: { isAuthenticated: true, user: { role } },
    bookings: { bookings: [], isLoading: false, error: null, pagination: null },
  });

  it('shows one next step for a customer, with no zero cards or filters', async () => {
    const { default: MyBookings } = await import('./MyBookings');
    renderWithProviders(<MyBookings />, { preloadedState: state('customer'), route: '/bookings' });
    expect(screen.getByText('No bookings yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /book a technician/i })).toHaveAttribute('href', '/booking-flow');
    expect(screen.queryByText(/total bookings/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/search by booking/i)).toBeNull();
  });

  it('points a technician at their profile, without promising "AI matching"', async () => {
    const { default: MyBookings } = await import('./MyBookings');
    renderWithProviders(<MyBookings />, { preloadedState: state('technician'), route: '/bookings' });
    expect(screen.getByRole('link', { name: /complete my profile/i })).toHaveAttribute('href', '/settings');
    expect(screen.queryByText(/\bAI\b/)).toBeNull();
  });
});
