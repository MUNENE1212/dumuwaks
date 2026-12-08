import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import axios from '@/lib/axios';
import { User, LoginCredentials, RegisterData, AuthResponse } from '@/types';
import { STORAGE_KEYS } from '@/config/constants';
import toast from 'react-hot-toast';

export interface AuthState {
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /** Machine-readable reason for the last auth failure, e.g. ALREADY_REGISTERED. */
  errorCode: string | null;
  /** false when sign-up succeeded but the verification email could not be sent. */
  verificationEmailSent: boolean | null;
  /** Set between the password step and the 2FA code step of login. */
  twoFactorTempToken?: string | null;
}

const initialState: AuthState = {
  user: JSON.parse(localStorage.getItem(STORAGE_KEYS.USER) || 'null'),
  token: localStorage.getItem(STORAGE_KEYS.TOKEN),
  refreshToken: localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN),
  isAuthenticated: !!localStorage.getItem(STORAGE_KEYS.TOKEN),
  isLoading: false,
  error: null,
  errorCode: null,
  verificationEmailSent: null,
  twoFactorTempToken: null,
};

/** Where each role starts after logging in. */
export function homeFor(user: { role?: string; twoFactorEnabled?: boolean } | null | undefined): string {
  if (user?.role === 'admin') return user.twoFactorEnabled ? '/admin' : '/setup-2fa';
  if (user?.role === 'support') return '/support-dashboard';
  return '/dashboard';
}

const storeSession = (data: AuthResponse) => {
  localStorage.setItem(STORAGE_KEYS.TOKEN, data.token);
  if (data.refreshToken) localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, data.refreshToken);
  localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(data.user));
};

// Async thunks
export const login = createAsyncThunk(
  'auth/login',
  async (credentials: LoginCredentials, { rejectWithValue }) => {
    try {
      const response = await axios.post<AuthResponse>('/auth/login', credentials);
      // 2FA accounts get a short-lived temp token and must send a code next.
      if (response.data.requires2FA) return response.data;
      storeSession(response.data);
      toast.success('Login successful!');
      return response.data;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Login failed. Please check your credentials.';
      return rejectWithValue(message);
    }
  }
);

export const verifyTwoFactor = createAsyncThunk(
  'auth/verifyTwoFactor',
  async ({ tempToken, code }: { tempToken: string; code: string }, { rejectWithValue }) => {
    try {
      const response = await axios.post<AuthResponse>('/auth/verify-2fa', { tempToken, code });
      storeSession(response.data);
      toast.success('Login successful!');
      return response.data;
    } catch (error: any) {
      return rejectWithValue(error.response?.data?.message || 'That code did not work. Try the newest one.');
    }
  }
);

export const register = createAsyncThunk(
  'auth/register',
  async (userData: RegisterData, { rejectWithValue }) => {
    try {
      const response = await axios.post<AuthResponse>('/auth/register', userData);
      const { token, refreshToken, user } = response.data;

      // Store tokens and user in localStorage
      localStorage.setItem(STORAGE_KEYS.TOKEN, token);
      if (refreshToken) {
        localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
      }
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));

      toast.success('Registration successful! Welcome to DumuWaks.');
      return response.data;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Registration failed. Please try again.';
      const code: string | null = error.response?.data?.code ?? null;
      return rejectWithValue({ message, code });
    }
  }
);

export const fetchCurrentUser = createAsyncThunk(
  'auth/fetchCurrentUser',
  async (_, { rejectWithValue }) => {
    try {
      const response = await axios.get<{ success: boolean; user: User }>('/auth/me');
      const { user } = response.data;

      // Update user in localStorage
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));

      return user;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Failed to fetch user data.';
      return rejectWithValue(message);
    }
  }
);

export const logout = createAsyncThunk('auth/logout', async () => {
  // Revoke token on server (best-effort — don't block logout on failure)
  try {
    await axios.post('/auth/logout');
  } catch {
    // Server unreachable — still clear local state
  }

  // Clear localStorage
  localStorage.removeItem(STORAGE_KEYS.TOKEN);
  localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
  localStorage.removeItem(STORAGE_KEYS.USER);

  toast.success('Logged out successfully.');
  return null;
});

export const updateProfile = createAsyncThunk(
  'auth/updateProfile',
  async (userData: Partial<User> & { userId: string }, { rejectWithValue }) => {
    try {
      const { userId, ...updates } = userData;
      const response = await axios.put(`/users/${userId}`, updates);

      // Update user in localStorage
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(response.data.user));

      toast.success('Profile updated successfully!');
      return response.data.user;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Failed to update profile';
      toast.error(message);
      return rejectWithValue(message);
    }
  }
);

export const verifyEmail = createAsyncThunk(
  'auth/verifyEmail',
  async (token: string, { rejectWithValue }) => {
    try {
      const response = await axios.get<{ success: boolean; message: string }>(`/auth/verify-email/${token}`);
      toast.success('Email verified successfully!');
      return response.data;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Email verification failed.';
      return rejectWithValue(message);
    }
  }
);

export const resendVerificationEmail = createAsyncThunk(
  'auth/resendVerificationEmail',
  async (email: string, { rejectWithValue }) => {
    try {
      const response = await axios.post<{ success: boolean; message: string }>('/auth/resend-verification-email', { email });
      toast.success('Verification email sent! Check your inbox.');
      return response.data;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Failed to resend verification email.';
      return rejectWithValue(message);
    }
  }
);

export const updateAvailability = createAsyncThunk(
  'auth/updateAvailability',
  async (
    { userId, isAvailable, schedule }: { userId: string; isAvailable?: boolean; schedule?: any },
    { rejectWithValue }
  ) => {
    try {
      const response = await axios.put(`/users/${userId}/availability`, {
        isAvailable,
        schedule,
      });

      toast.success('Availability updated successfully!');
      return response.data.availability;
    } catch (error: any) {
      const message = error.response?.data?.message || 'Failed to update availability';
      toast.error(message);
      return rejectWithValue(message);
    }
  }
);

// Slice
const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials: (
      state,
      action: PayloadAction<{ user: User; token: string; refreshToken: string }>
    ) => {
      state.user = action.payload.user;
      state.token = action.payload.token;
      state.refreshToken = action.payload.refreshToken;
      state.isAuthenticated = true;
    },
    updateUser: (state, action: PayloadAction<Partial<User>>) => {
      if (state.user) {
        state.user = { ...state.user, ...action.payload };
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(state.user));
      }
    },
    cancelTwoFactor: (state) => {
      state.twoFactorTempToken = null;
      state.error = null;
    },
    clearError: (state) => {
      state.error = null;
      state.errorCode = null;
    },
  },
  extraReducers: (builder) => {
    // Login
    builder
      .addCase(login.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.isLoading = false;
        if (action.payload.requires2FA) {
          state.twoFactorTempToken = action.payload.tempToken || null;
          state.error = null;
          return;
        }
        state.twoFactorTempToken = null;
        state.user = action.payload.user;
        state.token = action.payload.token;
        state.refreshToken = action.payload.refreshToken || null;
        state.isAuthenticated = true;
        state.error = null;
      })
      .addCase(login.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(verifyTwoFactor.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(verifyTwoFactor.fulfilled, (state, action) => {
        state.isLoading = false;
        state.twoFactorTempToken = null;
        state.user = action.payload.user;
        state.token = action.payload.token;
        state.refreshToken = action.payload.refreshToken || null;
        state.isAuthenticated = true;
      })
      .addCase(verifyTwoFactor.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      });

    // Register
    builder
      .addCase(register.pending, (state) => {
        state.isLoading = true;
        state.error = null;
        state.errorCode = null;
      })
      .addCase(register.fulfilled, (state, action) => {
        state.isLoading = false;
        state.user = action.payload.user;
        state.token = action.payload.token;
        state.refreshToken = action.payload.refreshToken || null;
        state.isAuthenticated = true;
        state.error = null;
        state.errorCode = null;
        state.verificationEmailSent = action.payload.verificationEmailSent ?? null;
      })
      .addCase(register.rejected, (state, action) => {
        state.isLoading = false;
        const payload = action.payload as { message: string; code: string | null } | undefined;
        state.error = payload?.message ?? 'Registration failed. Please try again.';
        state.errorCode = payload?.code ?? null;
      });

    // Fetch current user
    builder
      .addCase(fetchCurrentUser.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(fetchCurrentUser.fulfilled, (state, action) => {
        state.isLoading = false;
        state.user = action.payload;
      })
      .addCase(fetchCurrentUser.rejected, (state) => {
        state.isLoading = false;
        state.user = null;
        state.isAuthenticated = false;
      });

    // Logout
    builder.addCase(logout.fulfilled, (state) => {
      state.user = null;
      state.token = null;
      state.refreshToken = null;
      state.isAuthenticated = false;
      state.error = null;
    });

    // Update profile
    builder
      .addCase(updateProfile.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(updateProfile.fulfilled, (state, action) => {
        state.isLoading = false;
        state.user = action.payload;
      })
      .addCase(updateProfile.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      });

    // Update availability
    builder
      .addCase(updateAvailability.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(updateAvailability.fulfilled, (state, action) => {
        state.isLoading = false;
        if (state.user) {
          state.user.availability = action.payload;
          localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(state.user));
        }
      })
      .addCase(updateAvailability.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      });
  },
});

export const { setCredentials, updateUser, clearError, cancelTwoFactor } = authSlice.actions;
export default authSlice.reducer;
