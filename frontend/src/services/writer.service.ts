import axios from '@/lib/axios';

/** Writing help for staff email, in the DumuWaks voice (backend routes/writer.routes.js). */
export type WriteAction = 'draft' | 'improve' | 'shorten' | 'grammar' | 'swahili';
export type Tone = 'official' | 'warm' | 'firm' | 'apology';
export type Audience = 'customer' | 'provider' | 'staff' | 'other';

export interface WriteRequest {
  action: WriteAction;
  tone?: Tone;
  audience?: Audience;
  purpose?: string;
  notes?: string;
  subject?: string;
  text?: string;
  recipientName?: string;
  providerTitle?: string;
}
export interface WriteResult {
  subject: string;
  body: string;
  checks: string[];
}

const quiet = { quietErrors: true };

export const writerEnabled = async (): Promise<boolean> => {
  try {
    return Boolean((await axios.get('/mail/write/status', quiet)).data.data.enabled);
  } catch {
    return false;
  }
};

export const writeEmail = async (req: WriteRequest): Promise<WriteResult> => {
  try {
    return (await axios.post('/mail/write', req, { ...quiet, timeout: 100_000 })).data.data;
  } catch (e) {
    const d = (e as { response?: { data?: { message?: string; errors?: { message: string }[] } } })?.response?.data;
    throw new Error(d?.errors?.[0]?.message || d?.message || 'The writing helper could not be reached.');
  }
};
