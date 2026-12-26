import axios from '@/lib/axios';

/** The @dumuwaks.co.ke mailboxes inside the staff dashboard (backend routes/inbox.routes.js). */
export type Folder = 'INBOX' | 'Sent' | 'Drafts' | 'Junk' | 'Trash' | 'Archives';
export type MoveTo = 'INBOX' | 'Archives' | 'Junk' | 'Trash';

export interface Address {
  name: string;
  email: string;
}
export interface MailboxSummary {
  local: string;
  address: string;
  unseen: number;
  folders: { name: Folder; messages: number; unseen: number }[];
  problem?: string;
}
export interface MessageRow {
  uid: number;
  from: Address;
  to: Address[];
  subject: string;
  date: string;
  size: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
}
export interface MessagePage {
  total: number;
  page: number;
  pages: number;
  messages: MessageRow[];
}
export interface Message {
  uid: number;
  size: number;
  tooBig?: boolean;
  from: Address;
  replyTo: Address[];
  to: Address[];
  cc: Address[];
  subject: string;
  date: string;
  messageId: string | null;
  references: string[];
  seen: boolean;
  text: string;
  cut?: boolean;
  attachments: { n: number; name: string; type: string; size: number }[];
  person: { _id: string; name: string; role: string; status?: string; staff?: boolean } | null;
}
export interface Outgoing {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
  replyTo?: { folder: Folder; uid: number };
}

const BASE = '/mail/inbox';
const quiet = { quietErrors: true };

export class InboxApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}
const wrap = <T,>(p: Promise<T>): Promise<T> =>
  p.catch((e) => {
    const d = e?.response?.data;
    throw new InboxApiError(d?.errors?.[0]?.message || d?.message || 'Could not reach the mail server', d?.code);
  });

export const mailboxes = async (): Promise<MailboxSummary[]> => (await wrap(axios.get(BASE, quiet))).data.data.mailboxes;
export const unreadCount = async (): Promise<number> => (await wrap(axios.get(`${BASE}/unread`, quiet))).data.data.unread;
export const listMessages = async (local: string, folder: Folder, page = 1): Promise<MessagePage> =>
  (await wrap(axios.get(`${BASE}/${encodeURIComponent(local)}/${folder}`, { params: { page }, ...quiet }))).data.data;
export const readMessage = async (local: string, folder: Folder, uid: number): Promise<Message> =>
  (await wrap(axios.get(`${BASE}/${encodeURIComponent(local)}/${folder}/${uid}`, quiet))).data.data;
export const flagMessage = async (local: string, folder: Folder, uid: number, flag: 'seen' | 'unseen' | 'flagged' | 'unflagged') =>
  wrap(axios.post(`${BASE}/${encodeURIComponent(local)}/${folder}/${uid}/flag`, { flag }, quiet));
export const moveMessage = async (local: string, folder: Folder, uid: number, to: MoveTo): Promise<string> =>
  (await wrap(axios.post(`${BASE}/${encodeURIComponent(local)}/${folder}/${uid}/move`, { to }, quiet))).data.message;
export const ticketFromMessage = async (local: string, folder: Folder, uid: number): Promise<{ message: string; ticketNumber: string }> => {
  const r = (await wrap(axios.post(`${BASE}/${encodeURIComponent(local)}/${folder}/${uid}/ticket`, {}, quiet))).data;
  return { message: r.message, ticketNumber: r.data.ticketNumber };
};
export const sendMail = async (local: string, m: Outgoing): Promise<string> =>
  (await wrap(axios.post(`${BASE}/${encodeURIComponent(local)}/send`, m, quiet))).data.message;
export async function downloadAttachment(local: string, folder: Folder, uid: number, n: number, name: string) {
  const r = await wrap(axios.get(`${BASE}/${encodeURIComponent(local)}/${folder}/${uid}/attachments/${n}`, { responseType: 'blob', ...quiet }));
  const url = URL.createObjectURL(r.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
