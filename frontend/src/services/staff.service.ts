import axios from '@/lib/axios';

export type StaffRole = 'admin' | 'support';
export type StaffAction = 'invite' | 'reset-password' | 'handover' | 'reset-2fa' | 'role' | 'deactivate' | 'activate';

export interface StaffPerson {
  _id: string;
  firstName?: string;
  lastName?: string;
  email: string;
  phoneNumber?: string;
  role: string;
  /** false for a role the platform no longer has */
  roleKnown: boolean;
  status: string;
  twoFactorEnabled: boolean;
  lastLogin: string | null;
  linkPending: boolean;
  createdAt: string;
}

export interface StaffEvent {
  _id: string;
  action: string;
  result: 'ok' | 'refused' | 'failed';
  code?: string;
  reason?: string;
  detail?: { from?: string; to?: string; role?: string };
  createdAt: string;
  actor?: { firstName?: string; lastName?: string };
  target?: { firstName?: string; lastName?: string };
}

export interface StaffFields {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
  role?: string;
  reason?: string;
}

const staffService = {
  async list(): Promise<{ people: StaffPerson[]; history: StaffEvent[] }> {
    const res = await axios.get('/admin/staff', { quietErrors: true });
    return res.data.data;
  },
  /** Errors are shown in the dialog, so no toast. */
  async change(action: StaffAction, id: string | null, body: StaffFields & { totp: string }): Promise<{ message: string; mailed?: boolean }> {
    const res = await axios.post(action === 'invite' ? '/admin/staff' : `/admin/staff/${id}/${action}`, body, { quietErrors: true });
    return { message: res.data.message, mailed: res.data.data?.mailed };
  },
};

export default staffService;
