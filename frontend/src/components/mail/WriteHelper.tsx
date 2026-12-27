import React, { useEffect, useState } from 'react';
import { AlertTriangle, Sparkles, Undo2 } from 'lucide-react';
import { writeEmail, writerEnabled, type Audience, type Tone, type WriteAction } from '@/services/writer.service';

/**
 * Writing help beside any staff email: draft from a purpose, or improve,
 * shorten, correct or translate what is written, in the DumuWaks voice. It
 * fills the fields; the staff member reads, edits and sends. Undo puts back
 * what was there.
 */

let enabledOnce: Promise<boolean> | null = null;
const isEnabled = () => (enabledOnce ||= writerEnabled());
/** Test helper. */
export const _resetWriterStatus = () => {
  enabledOnce = null;
};

const TONES: { value: Tone; label: string }[] = [
  { value: 'official', label: 'Official' },
  { value: 'warm', label: 'Warm' },
  { value: 'firm', label: 'Firm, polite' },
  { value: 'apology', label: 'Apology' },
];

const ACTIONS: { value: Exclude<WriteAction, 'draft'>; label: string }[] = [
  { value: 'improve', label: 'Improve' },
  { value: 'shorten', label: 'Shorten' },
  { value: 'grammar', label: 'Fix grammar' },
  { value: 'swahili', label: 'Kiswahili' },
];

export interface WriteHelperProps {
  subject: string;
  body: string;
  onApply: (v: { subject: string; body: string }) => void;
  audience?: Audience;
  recipientName?: string;
  providerTitle?: string;
  /** Campaign mail: keep {first name} and the like. */
  placeholders?: boolean;
}

const WriteHelper: React.FC<WriteHelperProps> = ({ subject, body, onApply, audience, recipientName, providerTitle, placeholders }) => {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [purpose, setPurpose] = useState('');
  const [notes, setNotes] = useState('');
  const [tone, setTone] = useState<Tone>('official');
  const [busy, setBusy] = useState<WriteAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checks, setChecks] = useState<string[]>([]);
  const [before, setBefore] = useState<{ subject: string; body: string } | null>(null);

  useEffect(() => {
    let live = true;
    isEnabled().then((on) => live && setEnabled(on));
    return () => {
      live = false;
    };
  }, []);

  if (enabled === null) return null;
  if (!enabled) {
    return <p className="text-caption text-ink-muted">Writing help is off until the Z.ai key is set on the server.</p>;
  }

  const run = async (action: WriteAction) => {
    setProblem(null);
    setBusy(action);
    try {
      const r = await writeEmail({
        action,
        tone,
        audience,
        recipientName,
        providerTitle,
        purpose: purpose.trim() || undefined,
        notes: [notes.trim(), placeholders ? 'Keep placeholders in curly brackets exactly, such as {first name}.' : ''].filter(Boolean).join('\n') || undefined,
        subject: subject.trim() || undefined,
        text: body || undefined,
      });
      setBefore({ subject, body });
      onApply({ subject: r.subject || subject, body: r.body });
      setChecks(r.checks);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const hasText = body.replace(/\n{2,}On [^\n]* wrote:[\s\S]*$/, '').trim().length > 0;

  return (
    <details className="rounded-sm border border-line bg-surface-100 p-3">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-body-sm text-ink">
        <Sparkles className="h-4 w-4 text-lumen-ink" aria-hidden="true" /> Writing help
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block text-body-sm text-ink">
          What is this email for?
          <input
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            maxLength={600}
            className="input mt-1.5 h-11 w-full"
            placeholder="e.g. Ask them to add photos of their work"
          />
        </label>
        <label className="block text-body-sm text-ink">
          Facts to include (optional)
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={3800}
            rows={3}
            className="input mt-1.5 w-full font-sans"
            placeholder="Dates, amounts, links. The helper uses only what you give it."
          />
        </label>
        <label className="block text-body-sm text-ink">
          Tone
          <select value={tone} onChange={(e) => setTone(e.target.value as Tone)} className="input mt-1.5 h-11 w-full">
            {TONES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => run('draft')} disabled={Boolean(busy) || !purpose.trim()} className="btn btn-primary btn-sm h-11">
            {busy === 'draft' ? 'Writing…' : 'Write a draft'}
          </button>
          {ACTIONS.map((a) => (
            <button key={a.value} type="button" onClick={() => run(a.value)} disabled={Boolean(busy) || !hasText} className="btn btn-outline btn-sm h-11">
              {busy === a.value ? 'Working…' : a.label}
            </button>
          ))}
          {before && (
            <button
              type="button"
              onClick={() => {
                onApply(before);
                setBefore(null);
                setChecks([]);
              }}
              className="btn btn-ghost btn-sm h-11"
            >
              <Undo2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Undo
            </button>
          )}
        </div>
        <p className="text-caption text-ink-muted">Email addresses and phone numbers are hidden from the helper. Read the result before you send it.</p>
        {problem && (
          <p role="alert" className="text-body-sm text-fault-ink">
            {problem}
          </p>
        )}
        {checks.length > 0 && (
          <div role="status" className="rounded-sm border border-warn/40 bg-warn-100 p-3">
            <p className="flex items-center gap-2 text-body-sm text-ink">
              <AlertTriangle className="h-4 w-4 text-warn-ink" aria-hidden="true" /> Check before sending
            </p>
            <ul className="mt-1 list-disc pl-6 text-body-sm text-ink">
              {checks.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
};

export default WriteHelper;
