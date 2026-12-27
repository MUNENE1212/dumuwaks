import React, { lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import ErrorBoundary, { FeatureErrorBoundary } from './components/ErrorBoundary';
import Layout from './components/layout/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import { PWAInstallPrompt } from './components/pwa/PWAInstallPrompt';
import { OfflineIndicator } from './components/pwa/OfflineIndicator';
import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';
import { AIDiagnosticBot } from './components/bot/AIDiagnosticBot';
import { useAppSelector } from './store/hooks';
import { homeFor } from './store/slices/authSlice';
import ToBookingFlow from './components/booking/ToBookingFlow';
import { useSocket } from './hooks/useSocket';
import { ThemeProvider } from './contexts/ThemeContext';
import ScrollToTop from './components/common/ScrollToTop';
import UpdateBanner from './components/common/UpdateBanner';
import { TrafficCounter } from './lib/traffic';

// Opened pages only: the first visit is often a phone on 3G
const JoinSteps = lazy(() => import('./pages/JoinSteps'));
const PaymentsDesk = lazy(() => import('./pages/PaymentsDesk'));
const ReportsDesk = lazy(() => import('./pages/ReportsDesk'));
const MyReports = lazy(() => import('./pages/MyReports'));
const TechnicianDesk = lazy(() => import('./pages/TechnicianDesk'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const FindTechnicians = lazy(() => import('./pages/FindTechnicians'));
const PeopleDesk = lazy(() => import('./pages/PeopleDesk'));
const PersonPage = lazy(() => import('./pages/PersonPage'));
const BrowsePros = lazy(() => import('./pages/BrowsePros'));
const TechnicianProfile = lazy(() => import('./pages/TechnicianProfile'));
const UserProfile = lazy(() => import('./pages/UserProfile'));
const MyBookings = lazy(() => import('./pages/MyBookings'));
const CreateBookingFlow = lazy(() => import('./pages/CreateBookingFlow'));
const BookingDetail = lazy(() => import('./pages/BookingDetail'));
const MatchingPreferences = lazy(() => import('./pages/MatchingPreferences'));
const ProfileSettings = lazy(() => import('./pages/ProfileSettings'));
const Messages = lazy(() => import('./pages/Messages'));
const Support = lazy(() => import('./pages/Support'));
const WhatsAppSupport = lazy(() => import('./pages/WhatsAppSupport'));
const PostDetail = lazy(() => import('./pages/PostDetail'));
const SavedPosts = lazy(() => import('./pages/SavedPosts'));
const About = lazy(() => import('./pages/About'));
const Careers = lazy(() => import('./pages/Careers'));
const HowItWorks = lazy(() => import('./pages/HowItWorks'));
const FAQ = lazy(() => import('./pages/FAQ'));
const Terms = lazy(() => import('./pages/Terms'));
const Privacy = lazy(() => import('./pages/Privacy'));
const InstallPWA = lazy(() => import('./pages/InstallPWA'));
const InstallApp = lazy(() => import('./pages/InstallApp'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AdminDashboardNew = lazy(() => import('./pages/admin/Dashboard'));
const SystemSettings = lazy(() => import('./pages/SystemSettings'));
const SupportDashboard = lazy(() => import('./pages/SupportDashboard'));
const WhatsAppDesk = lazy(() => import('./pages/WhatsAppDesk'));
const SetupTwoFactor = lazy(() => import('./pages/SetupTwoFactor'));
const MailCenter = lazy(() => import('./pages/MailCenter'));

/** Not on the join steps: on a phone it covers the form, which has its own help line. */
const Assistant: React.FC = () => (useLocation().pathname === '/join' ? null : <AIDiagnosticBot />);

const App: React.FC = () => {
  const { isAuthenticated, user } = useAppSelector((state) => state.auth);
  const home = homeFor(user);

  // Initialize socket connection
  useSocket();

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <BrowserRouter>
          <ScrollToTop />
          <UpdateBanner />
          <TrafficCounter role={user?.role} />

          {/* PWA Components */}
          <OfflineIndicator />
          <PWAInstallPrompt />

          {/* One floating control: the assistant for members, WhatsApp (in Layout) for visitors */}
          {isAuthenticated && <Assistant />}

          <Toaster
            position="top-right"
            toastOptions={{
              duration: 4000,
              style: {
                background: '#1d1811',
                color: '#f5eee1',
                border: '1px solid #453a29',
                borderRadius: '4px',
                fontFamily: 'var(--font-sans)',
              },
              success: {
                duration: 3000,
                iconTheme: {
                  primary: '#5cb860',
                  secondary: '#1d1811',
                },
              },
              error: {
                duration: 4000,
                iconTheme: {
                  primary: '#e0705c',
                  secondary: '#1d1811',
                },
              },
            }}
          />

        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<Layout />}>
            <Route index element={isAuthenticated ? <Navigate to={home} /> : <Home />} />
            <Route path="login" element={isAuthenticated ? <Navigate to={home} /> : <Login />} />
            <Route path="register" element={isAuthenticated ? <Navigate to={user?.role === 'technician' ? '/join' : home} /> : <Register />} />

            {/* Email Verification */}
            <Route path="verify-email/:token" element={<VerifyEmail />} />

            {/* Password reset (the email links to /reset-password/:token) */}
            <Route path="forgot-password" element={<ForgotPassword />} />
            <Route path="reset-password/:token" element={<ResetPassword />} />

            {/* Public Pages (no login required) */}
            <Route path="about" element={<About />} />
            <Route path="careers" element={<Careers />} />
            {/* /donate removed: it published payment details nobody could verify (GAPS P13). */}
            <Route path="how-it-works" element={<HowItWorks />} />
            <Route path="faq" element={<FAQ />} />
            <Route path="terms" element={<Terms />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="install-pwa" element={<InstallPWA />} />
            <Route path="install-app" element={<InstallApp />} />
            <Route path="whatsapp-support" element={<WhatsAppSupport />} />
            {/* Public: the directory and every provider's own page, shared on WhatsApp and QR codes */}
            <Route path="pros" element={<BrowsePros />} />
            <Route path="technicians/:id" element={<TechnicianProfile />} />
            <Route path="profile/:id" element={<UserProfile />} />

            {/* Protected Routes */}
            <Route element={<ProtectedRoute />}>
              <Route path="setup-2fa" element={<SetupTwoFactor />} />
              <Route path="join" element={<JoinSteps />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="find-technicians" element={<FindTechnicians />} />
              {/* One booking route. The old ones redirect and keep their state and query. */}
              <Route path="booking-flow" element={<FeatureErrorBoundary name="Booking"><CreateBookingFlow /></FeatureErrorBoundary>} />
              <Route path="booking/create" element={<ToBookingFlow />} />
              <Route path="book" element={<ToBookingFlow />} />
              <Route path="bookings/:id" element={<FeatureErrorBoundary name="Booking Details"><BookingDetail /></FeatureErrorBoundary>} />
              <Route path="bookings" element={<MyBookings />} />
              <Route path="messages" element={<FeatureErrorBoundary name="Messages"><Messages /></FeatureErrorBoundary>} />
              <Route path="posts/:postId" element={<PostDetail />} />
              <Route path="saved-posts" element={<SavedPosts />} />
              <Route path="support" element={<Support />} />
              <Route path="preferences" element={<MatchingPreferences />} />
              <Route path="settings" element={<ProfileSettings />} />

            </Route>

            {/* Admin: one dashboard (admin/*). The older /admin page and
                /admin/reports called endpoints that do not exist (GAPS P6). */}
            <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
              <Route path="admin/*" element={<FeatureErrorBoundary name="Admin"><AdminDashboardNew /></FeatureErrorBoundary>} />
              <Route path="admin/settings" element={<SystemSettings />} />
            </Route>

            {/* Support desk: support and admin, the roles the API authorises */}
            <Route element={<ProtectedRoute allowedRoles={['support', 'admin']} />}>
              <Route path="support-dashboard" element={<SupportDashboard />} />
              <Route path="whatsapp-desk" element={<FeatureErrorBoundary name="WhatsApp desk"><WhatsAppDesk /></FeatureErrorBoundary>} />
              <Route path="payments-desk" element={<FeatureErrorBoundary name="Payments"><PaymentsDesk /></FeatureErrorBoundary>} />
              <Route path="reports-desk" element={<FeatureErrorBoundary name="Reports"><ReportsDesk /></FeatureErrorBoundary>} />
              <Route path="my-reports" element={<MyReports />} />
              <Route path="technician-desk" element={<FeatureErrorBoundary name="Technicians"><TechnicianDesk /></FeatureErrorBoundary>} />
              <Route path="mail" element={<FeatureErrorBoundary name="Mail"><MailCenter /></FeatureErrorBoundary>} />
              <Route path="people" element={<FeatureErrorBoundary name="People"><PeopleDesk /></FeatureErrorBoundary>} />
              <Route path="people/:id" element={<FeatureErrorBoundary name="Person"><PersonPage /></FeatureErrorBoundary>} />
            </Route>

            {/* 404 Page */}
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
