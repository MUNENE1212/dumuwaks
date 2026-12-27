/**
 * Admin email (group outreach and one-to-one) and the traffic report.
 * Backend: routes/outreach.routes.js and routes/traffic.routes.js.
 */
import axios from '@/lib/axios';

export type OutreachRole = 'customer' | 'technician' | 'corporate';
export type OutreachStatus = 'draft' | 'sending' | 'paused' | 'done' | 'cancelled';
export type OutreachChannel = 'email' | 'whatsapp' | 'sms';

export interface OutreachInput {
  title: string;
  kind: 'service' | 'marketing';
  /** Email (default), WhatsApp on the 0799 line, or SMS once a provider is set up. Phone channels: service only. */
  channel?: OutreachChannel;
  audience: {
    roles: OutreachRole[];
    emailVerifiedOnly?: boolean;
    idCheckedOnly?: boolean;
    joinedAfter?: string;
    joinedBefore?: string;
    /** Providers offering any of these kinds of work */
    categories?: string[];
    /** Town or county, any of these */
    places?: string[];
    /** Providers still missing any of these steps */
    missing?: ('email' | 'work' | 'area' | 'id' | 'payout')[];
  };
  subject: string;
  heading: string;
  body: string;
  button?: { label?: string; href?: string };
}

export interface Outreach extends OutreachInput {
  _id: string;
  status: OutreachStatus;
  stoppedReason?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  problem: string | null;
  /** Why the channel cannot send right now (not connected), not about the message. */
  channelDown?: string | null;
  progress: { sent: number; refused?: number; unknown?: number; claimed?: number; skipped?: number; failed?: number };
  /** WhatsApp: the 0799 line's campaign, as it last reported. */
  line?: { key?: string; status?: string; counts?: { sent: number; skipped: number; failed: number }; leftOut?: Record<string, number>; checkedAt?: string };
}

export interface OutreachRules {
  dailyCap: number;
  secondsApart: number;
  hours: string;
}

export interface OutreachPlan {
  report: { total: number; toSend: Record<string, number>; skipped: Record<string, number> };
  problem: string | null;
  /** Email: subject, html and text. WhatsApp and SMS: the text only. */
  preview: { subject?: string; html?: string; text: string } | null;
  channelDown?: string | null;
  /** WhatsApp: the 0799 line's own verdict on who it may reach. */
  line?: { total: number; eligible: number; excluded: { reason: string; count: number; why: string }[] };
  lineError?: string;
}

const BASE = '/admin/outreach';

export async function listOutreach(): Promise<{ items: Outreach[]; rules: OutreachRules }> {
  const { data } = await axios.get(BASE);
  return { items: data.data, rules: data.rules };
}
export async function createOutreach(input: OutreachInput): Promise<Outreach> {
  return (await axios.post(BASE, input)).data.data;
}
export async function updateOutreach(id: string, input: Partial<OutreachInput>): Promise<Outreach> {
  return (await axios.patch(`${BASE}/${id}`, input)).data.data;
}
export async function deleteOutreach(id: string): Promise<void> {
  await axios.delete(`${BASE}/${id}`);
}
export async function planOutreach(id: string): Promise<OutreachPlan> {
  return (await axios.get(`${BASE}/${id}/plan`)).data.data;
}
export async function proofOutreach(id: string): Promise<string> {
  return (await axios.post(`${BASE}/${id}/proof`)).data.message;
}
export async function startOutreach(id: string, totp: string): Promise<string> {
  return (await axios.post(`${BASE}/${id}/start`, { totp })).data.message;
}
export async function pauseOutreach(id: string): Promise<void> {
  await axios.post(`${BASE}/${id}/pause`);
}
export async function cancelOutreach(id: string): Promise<void> {
  await axios.post(`${BASE}/${id}/cancel`);
}

export interface TrafficDay {
  day: string;
  views: number;
  visitors: number;
  wa: number;
  signups: number;
  technicians: number;
  bookings: number;
  requests: number;
}
export interface TrafficReport {
  days: number;
  from: string;
  to: string;
  totals: Omit<TrafficDay, 'day'>;
  series: TrafficDay[];
  pages: { key: string; count: number }[];
  sources: { key: string; count: number }[];
  devices: { key: string; count: number }[];
  whatsapp: { key: string; count: number }[];
  countingSince: string | null;
}
export async function getTraffic(days: number): Promise<TrafficReport> {
  return (await axios.get('/admin/traffic', { params: { days } })).data.data;
}
