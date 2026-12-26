import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import { Copy, Download, Share2 } from 'lucide-react';
import { WhatsAppGlyph } from '@/components/common/WhatsAppButton';
import { providerLabel } from '@/lib/providerWords';

/**
 * A provider's own public page: the link, a WhatsApp share and a QR code to
 * print or put on a Status. Anyone can open the page without an account.
 */
const ShareProfileCard: React.FC<{ userId: string; name: string; title?: string }> = ({ userId, name, title }) => {
  const url = `${window.location.origin}/technicians/${userId}`;
  const [qr, setQr] = useState<string | null>(null);
  const message = `${name}, ${providerLabel(title).toLowerCase()} on DumuWaks. See my work and book me: ${url}`;
  const invite = `${window.location.origin}/register?role=technician&src=invite&ref=${userId}`;
  const inviteMessage = `I get work through DumuWaks. Anyone with a skill can join free and get their own page: ${invite}`;

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 480, color: { dark: '#000000', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy. Hold the link to copy it.');
    }
  };

  const share = async () => {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `${name} on DumuWaks`, text: message, url });
      } catch {
        /* closed without sharing */
      }
    } else copy();
  };

  return (
    <section className="rounded-md border border-line bg-surface-100 p-6" aria-labelledby="share-profile-heading">
      <h2 id="share-profile-heading" className="text-heading">Your public page</h2>
      <p className="mt-2 text-body-sm text-ink-muted">
        Anyone can open it, no account needed: your work, ratings and a way to book you. Share it on your WhatsApp Status, with
        customers, or print the code.
      </p>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
        {qr && (
          <img src={qr} alt={`QR code for ${url}`} className="h-36 w-36 shrink-0 rounded-sm border border-line bg-white p-1" />
        )}
        <div className="min-w-0 flex-1">
          <p className="break-all font-mono text-body-sm text-ink">{url}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={copy} className="btn btn-outline btn-sm h-11">
              <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Copy link
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-sm h-11"
            >
              <WhatsAppGlyph className="mr-1.5 h-4 w-4" />
              Share on WhatsApp
            </a>
            <button type="button" onClick={share} className="btn btn-outline btn-sm h-11">
              <Share2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Share
            </button>
            {qr && (
              <a href={qr} download="dumuwaks-qr.png" className="btn btn-outline btn-sm h-11">
                <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Save QR code
              </a>
            )}
            <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm h-11">
              Open my page
            </a>
          </div>
        </div>
      </div>

      <div className="mt-6 border-t border-line pt-5">
        <h3 className="text-body font-semibold text-ink">Invite another provider</h3>
        <p className="mt-1 text-body-sm text-ink-muted">
          Know a fundi, a photographer, a tutor or anyone good at what they do? Send them your invite link; we note that they came
          through you.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href={`https://wa.me/?text=${encodeURIComponent(inviteMessage)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-outline btn-sm h-11"
          >
            <WhatsAppGlyph className="mr-1.5 h-4 w-4" />
            Invite on WhatsApp
          </a>
          <button
            type="button"
            className="btn btn-outline btn-sm h-11"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(invite);
                toast.success('Invite link copied');
              } catch {
                toast.error('Could not copy');
              }
            }}
          >
            <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Copy invite link
          </button>
        </div>
      </div>
    </section>
  );
};

export default ShareProfileCard;
