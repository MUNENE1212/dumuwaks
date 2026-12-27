import axios from '@/lib/axios';

export type Purpose = 'deposit' | 'balance' | 'payout' | 'refund';
export interface ManualPayView {
  enabled: boolean;
  status: string;
  bookingNumber: string;
  total: number;
  deposit: number;
  received: number;
  depositPaid: boolean;
  technicianGets?: number;
  due?: { purpose: 'deposit' | 'balance'; amount: number; checking: boolean; code?: string; refused?: string };
  payTo: { type: 'till' | 'paybill'; number: string; name: string } | null;
  moved: { _id: string; purpose: Purpose; amount: number; code: string; at: string }[];
  owed: { _id: string; purpose: Purpose; amount: number }[];
  /** Daraja STK: the M-Pesa PIN prompt on the customer's phone. Off unless switched on. */
  stk?: { available: boolean; last?: { status: 'sent' | 'paid' | 'failed' | 'review'; purpose: 'deposit' | 'balance'; amount: number; at: string; why?: string } };
}
export interface StkReviewRow {
  _id: string;
  booking: { _id: string; number: string };
  person: string;
  purpose: 'deposit' | 'balance';
  amount: number;
  phoneEnd: string;
  receipt: string | null;
  reason: string;
  at: string;
}
interface Row {
  _id: string;
  purpose: Purpose;
  amountDue: number;
  booking: { _id: string; number: string; total: number };
  person: { name: string; phoneNumber: string };
}
export interface ConfirmRow extends Row {
  code: string;
  submittedAt: string;
  tries: number;
}
export interface SendRow extends Row {
  frozen: boolean;
  to: { name: string; method?: string; number?: string; bank?: string; problem?: 'NO_DESTINATION' | 'DESTINATION_NEW' };
}
export interface Queue {
  confirm: ConfirmRow[];
  send: SendRow[];
  disputes: { _id: string; number: string; reason?: string; since?: string; held: number }[];
}
export interface DailyLine {
  _id: string;
  kind: Purpose;
  amount: number;
  code: string;
  at: string;
  booking?: string;
  by: string | null;
  via?: 'code' | 'stk';
}
export interface Daily {
  date: string;
  in: DailyLine[];
  out: DailyLine[];
  totalIn: number;
  totalOut: number;
  leftAtEndOfDay: number;
  owedNow: { payouts: number; refunds: number; count: number };
}

export const PURPOSE: Record<Purpose, string> = { deposit: 'Deposit', balance: 'Balance', payout: 'Technician’s share', refund: 'Refund' };
export const kes = (n: number) => `KES ${n.toLocaleString('en-KE')}`;

const quiet = { quietErrors: true };
const get = async <T>(url: string): Promise<T> => (await axios.get(`/manual-payments${url}`, quiet)).data.data;
const post = async (url: string, body: object): Promise<{ message: string; data?: unknown }> => (await axios.post(`/manual-payments${url}`, body, quiet)).data;

export const getManualPay = (bookingId: string) => get<ManualPayView>(`/bookings/${bookingId}`);
export const sendCode = async (bookingId: string, code: string) => (await post(`/bookings/${bookingId}/code`, { code })).data as ManualPayView;
export const getQueue = () => get<Queue>('/queue');
export const sendPrompt = async (bookingId: string, phone?: string) => (await post(`/bookings/${bookingId}/stk`, phone ? { phone } : {})).message;
export const getStkReview = () => get<StkReviewRow[]>('/stk-review');
export const closeStk = (id: string, note: string) => post(`/stk/${id}/close`, { note });
export const getDaily = (date: string) => get<Daily>(`/daily?date=${date}`);
export const confirmPayment = (id: string, body: { code: string; amount: number; acceptDifference?: boolean }) => post(`/${id}/confirm`, body);
export const rejectPayment = (id: string, body: { code: string; reason: string }) => post(`/${id}/reject`, body);
export const recordSent = (id: string, body: { code: string; amount: number }) => post(`/${id}/sent`, body);
export const resolveDispute = (bookingId: string, body: { refund: number; notes: string }) => post(`/bookings/${bookingId}/resolve`, body);
export const reportProblem = (bookingId: string, reason: string) => axios.post(`/bookings/${bookingId}/dispute`, { reason, description: reason }, quiet);
