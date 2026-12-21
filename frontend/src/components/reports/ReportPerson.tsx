import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Flag, X } from 'lucide-react';
import { mailError as apiError } from '@/services/mail.service';
import { addPhoto, CATEGORIES, fileReport, type Category } from '@/services/reports.service';

/** "Report" link and its form. The person reported is never told who reported them. */
interface Props {
  targetUser: string;
  name: string;
  booking?: string;
  conversation?: string;
  className?: string;
}
const box = 'w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';

const ReportPerson: React.FC<Props> = ({ targetUser, name, booking, conversation, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category | ''>('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const length = description.trim().length;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      const added = await Promise.all([...files].slice(0, 5 - photos.length).map(addPhoto));
      setPhotos((p) => [...p, ...added].slice(0, 5));
    } catch (e) {
      setError(apiError(e, 'That photo did not upload. Try a smaller one.').message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!category) return;
    setBusy(true);
    setError(null);
    try {
      await fileReport({ targetUser, category, description: description.trim(), booking, conversation, evidenceUrls: photos });
      setSent(true);
    } catch (err) {
      setError(apiError(err, 'That did not send. Please try again.').message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setOpen(false);
    if (sent) {
      toast.success('Report sent');
      setSent(false);
      setCategory('');
      setDescription('');
      setPhotos([]);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`inline-flex min-h-[44px] items-center gap-2 text-body-sm text-ink-muted hover:text-ink ${className}`}>
        <Flag className="h-4 w-4" aria-hidden="true" />
        Report {name}
      </button>
    );
  }
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="report-title" className="fixed inset-0 z-50 flex items-end justify-center bg-surface-000/80 sm:items-center" onClick={close}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto border border-line bg-surface-200 p-5 sm:rounded-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 id="report-title" className="font-display text-lg font-semibold text-ink">
            Report {name}
          </h2>
          <button type="button" aria-label="Close" onClick={close} className="flex h-11 w-11 items-center justify-center text-ink-muted hover:text-ink">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink">
          If someone is in danger now, call <a className="font-mono underline" href="tel:999">999</a> or <a className="font-mono underline" href="tel:112">112</a> first.
        </p>
        {sent ? (
          <div className="mt-4 grid gap-3 text-body-sm text-ink">
            <p className="font-medium">Thank you. We have your report.</p>
            <p className="text-ink-muted">
              Our team reads every report and may call you. {name} is not told who reported them. You can follow it on{' '}
              <Link to="/my-reports" className="text-lumen-ink underline underline-offset-2">
                My reports
              </Link>
              .
            </p>
            <button type="button" className="btn btn-primary btn-sm justify-self-start" onClick={close}>
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-body-sm font-medium text-ink">What happened?</legend>
              {(Object.entries(CATEGORIES) as [Category, string][]).map(([k, label]) => (
                <label key={k} className="flex min-h-[44px] items-center gap-3 rounded-sm border border-line px-3 text-body-sm text-ink has-[:checked]:border-lumen">
                  <input type="radio" name="category" value={k} checked={category === k} onChange={() => setCategory(k)} />
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="grid gap-1">
              <span className="text-body-sm font-medium text-ink">Tell us what happened, with dates if you can</span>
              <textarea className={`${box} h-32 py-2`} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
              <span className={`font-mono text-caption ${length > 0 && length < 20 ? 'text-warn-ink' : 'text-ink-muted'}`}>{length < 20 ? `${20 - length} more characters needed` : `${length} / 2000`}</span>
            </label>
            <div className="grid gap-2">
              <span className="text-body-sm font-medium text-ink">Photos (optional, up to 5)</span>
              {photos.length > 0 && <p className="font-mono text-caption text-ink-muted">{photos.length} added</p>}
              {photos.length < 5 && (
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} aria-label="Add photos" className="text-body-sm text-ink-muted" onChange={(e) => upload(e.target.files)} />
              )}
            </div>
            <p className="text-caption text-ink-muted">Our team will look at it, talk to the people involved, and may suspend an account. {name} is not told who reported them.</p>
            {error && <p role="alert" className="text-body-sm text-fault-ink">{error}</p>}
            <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy || !category || length < 20}>
              {busy ? 'Sending…' : 'Send report'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default ReportPerson;
