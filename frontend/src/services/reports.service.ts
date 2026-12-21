import axios from '@/lib/axios';

export const CATEGORIES = {
  fraud: 'Took money or lied about money',
  unsafe_work: 'Unsafe work',
  harassment: 'Harassment or threats',
  impersonation: 'Pretending to be someone else',
  quality: 'Poor work',
  other: 'Something else',
} as const;
export type Category = keyof typeof CATEGORIES;
export type Status = 'open' | 'reviewing' | 'actioned' | 'dismissed';
export const STATUS: Record<Status, string> = { open: 'New', reviewing: 'Reviewing', actioned: 'Acted on', dismissed: 'Closed, no action' };

interface Person {
  _id: string;
  firstName: string;
  lastName: string;
  role: string;
  phoneNumber?: string;
  status?: string;
}
export interface StaffReport {
  _id: string;
  reporter: Person | null;
  targetUser: Person | null;
  booking?: { _id: string; bookingNumber: string; status: string } | null;
  category: Category;
  description: string;
  evidenceUrls: string[];
  status: Status;
  resolutionNote?: string;
  enforcement?: 'none' | 'suspended' | 'banned';
  handledBy?: { firstName: string; lastName: string } | null;
  createdAt: string;
  closedAt?: string;
  reportsAboutThisPerson: number;
}
export interface MyReport {
  _id: string;
  about: string;
  category: Category;
  description: string;
  status: Status;
  outcome: string;
  createdAt: string;
}
export interface NewReport {
  targetUser: string;
  category: Category;
  description: string;
  booking?: string;
  conversation?: string;
  evidenceUrls?: string[];
}

const quiet = { quietErrors: true };
export const fileReport = async (r: NewReport) => (await axios.post('/reports', r, quiet)).data as { message: string };
export const addPhoto = async (file: File): Promise<string> => {
  const form = new FormData();
  form.append('file', file);
  return (await axios.post('/reports/evidence', form, quiet)).data.data.url;
};
export const myReports = async (): Promise<MyReport[]> => (await axios.get('/reports/mine', quiet)).data.data;
export const listReports = async (q: { status?: string; category?: string; page?: number }) =>
  (await axios.get('/reports', { ...quiet, params: q })).data as { data: StaffReport[]; total: number; page: number; pages: number };
export const moveReport = async (id: string, body: { status: Status; note?: string; enforce?: 'none' | 'suspended' | 'banned' }) =>
  (await axios.patch(`/reports/${id}`, body, quiet)).data.data as { openBookings: { _id: string; bookingNumber: string; status: string }[] };
