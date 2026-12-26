import axios from '@/lib/axios';
import type { Channel, ContactChannels } from '@/lib/providerWords';

/** The people desk (backend/src/routes/people.routes.js): support and admin. */
export type PersonRole = 'customer' | 'technician' | 'corporate';
export type PersonStatus = 'active' | 'suspended' | 'banned' | 'deleted';

export interface PersonRow {
  _id: string;
  name: string;
  role: PersonRole;
  providerTitle?: string;
  email: string;
  phoneNumber: string;
  status: PersonStatus;
  emailVerified: boolean;
  idChecked: boolean;
  area: string | null;
  channels: Channel[];
  source: string | null;
  joined: string;
  lastLogin: string | null;
}

export interface PersonView {
  person: PersonRow & {
    firstName: string;
    lastName: string;
    businessName: string | null;
    bio: string | null;
    city: string | null;
    county: string | null;
    skills: { name: string; category: string }[];
    contactChannels: ContactChannels;
    newsByEmail: boolean;
    phoneVerified: boolean;
    statusReason: string | null;
    invitedBy: { _id: string; name: string } | null;
    invited: number;
  };
  bookings: { _id: string; number: string; status: string; category: string; as: 'customer' | 'provider'; date: string | null; amount: number | null; createdAt: string }[];
  tickets: { _id: string; ticketNumber: string; subject: string; status: string; priority: string; source: string; createdAt: string }[];
  whatsapp: { _id: string; kind: string; status: string; ref?: string; createdAt: string }[];
  emails: { _id: string; kind: string; subject?: string; status: 'sent' | 'failed'; createdAt: string }[];
  notes: { _id: string; text: string; by: string; createdAt: string }[];
  history: { action: string; result: string; by: string; createdAt: string; fields?: string[] }[];
}

export interface PersonEdit {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
  businessName?: string;
  bio?: string;
  city?: string;
  county?: string;
  providerTitle?: string;
  contactChannels?: Partial<ContactChannels>;
}

export interface NewPerson extends PersonEdit {
  role: 'customer' | 'technician';
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
}

/** Errors carry the server's message; a 409 on create may name the existing account. */
export class PeopleApiError extends Error {
  constructor(message: string, public existing?: string) {
    super(message);
  }
}
const fail = (e: unknown, fallback: string): never => {
  const data = (e as { response?: { data?: { message?: string; existing?: string; errors?: { message: string }[] } } })?.response?.data;
  throw new PeopleApiError(data?.errors?.[0]?.message || data?.message || fallback, data?.existing);
};
const quiet = { quietErrors: true };

export const searchPeople = async (params: { q?: string; role?: string; status?: string; page?: number }) => {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  try {
    return (await axios.get('/people', { params: clean, ...quiet })).data.data as { rows: PersonRow[]; total: number; page: number; pages: number };
  } catch (e) {
    return fail(e, 'Could not search');
  }
};

export const getPerson = async (id: string) => {
  try {
    return (await axios.get(`/people/${id}`, quiet)).data.data as PersonView;
  } catch (e) {
    return fail(e, 'Could not load this person');
  }
};

export const updatePerson = async (id: string, edit: PersonEdit) => {
  try {
    return (await axios.patch(`/people/${id}`, edit, quiet)).data.message as string;
  } catch (e) {
    return fail(e, 'Could not save');
  }
};

export const createPerson = async (person: NewPerson) => {
  try {
    const res = await axios.post('/people', person, quiet);
    return { id: res.data.data._id as string, message: res.data.message as string };
  } catch (e) {
    return fail(e, 'Could not make the account');
  }
};

export const addPersonNote = async (id: string, text: string) => {
  try {
    await axios.post(`/people/${id}/notes`, { text }, quiet);
  } catch (e) {
    fail(e, 'Could not save the note');
  }
};

export const emailPersonFromDesk = async (id: string, subject: string, message: string) => {
  try {
    return (await axios.post(`/people/${id}/email`, { subject, message }, quiet)).data.message as string;
  } catch (e) {
    return fail(e, 'Could not send');
  }
};
