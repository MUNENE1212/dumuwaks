import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import { Archive, ArrowLeft, Flag, Inbox as InboxIcon, Mail, MailOpen, Paperclip, PenSquare, RefreshCw, Reply, Ticket, Trash2 } from 'lucide-react';
import {
  downloadAttachment,
  flagMessage,
  listMessages,
  mailboxes as loadMailboxes,
  moveMessage,
  readMessage,
  sendMail,
  ticketFromMessage,
  type Folder,
  type MailboxSummary,
  type Message,
  type MessagePage,
  type Outgoing,
} from '@/services/inbox.service';
import WriteHelper from './WriteHelper';

/**
 * The @dumuwaks.co.ke mailboxes, in the dashboard on the staff member's own
 * login: read, reply, archive, make a ticket. Text only; attachments download.
 */

const FOLDER_LABEL: Record<Folder, string> = { INBOX: 'Inbox', Sent: 'Sent', Drafts: 'Drafts', Junk: 'Junk', Trash: 'Trash', Archives: 'Archive' };
const SHOWN: Folder[] = ['INBOX', 'Sent', 'Archives', 'Junk', 'Trash'];

const when = (d?: string) => {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return d;
  const today = new Date().toDateString() === t.toDateString();
  return today ? t.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : t.toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
};
const who = (a?: { name: string; email: string }) => (a ? a.name || a.email : '');
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const splitAddrs = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

const quote = (m: Message) =>
  `\n\n\nOn ${m.date}, ${who(m.from)} wrote:\n${m.text
    .split('\n')
    .slice(0, 200)
    .map((l) => `> ${l}`)
    .join('\n')}`;

const Compose: React.FC<{
  local: string;
  address: string;
  /** Every mailbox this person may send from; a reply stays in its own. */
  boxes?: MailboxSummary[];
  reply?: { message: Message; folder: Folder };
  onDone: () => void;
  onCancel: () => void;
}> = ({ local: shownLocal, address: shownAddress, boxes = [], reply, onDone, onCancel }) => {
  const m = reply?.message;
  const senders = boxes.filter((b) => !b.problem);
  const [local, setLocal] = useState(shownLocal);
  const address = senders.find((b) => b.local === local)?.address || shownAddress;
  const [to, setTo] = useState(m ? (m.replyTo[0]?.email || m.from.email) : '');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(m ? (/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`) : '');
  const [text, setText] = useState(m ? quote(m) : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const out: Outgoing = { to: splitAddrs(to), cc: splitAddrs(cc), subject: subject.trim(), text };
    if (m && reply) {
      out.inReplyTo = m.messageId;
      out.references = m.references;
      out.replyTo = { folder: reply.folder, uid: m.uid };
    }
    setBusy(true);
    try {
      toast.success(await sendMail(local, out));
      onDone();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} className="space-y-3" aria-label={m ? 'Reply' : 'New email'}>
      {!m && senders.length > 1 ? (
        <label className="block text-body-sm text-ink">
          From
          <select value={local} onChange={(e) => setLocal(e.target.value)} className="input mt-1.5 h-11 w-full font-mono">
            {senders.map((b) => (
              <option key={b.local} value={b.local}>
                {b.address}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-caption text-ink-muted">
          From <span className="font-mono text-ink">{address}</span>
        </p>
      )}
      <label className="block text-body-sm text-ink">
        To
        <input value={to} onChange={(e) => setTo(e.target.value)} required className="input mt-1.5 h-11 w-full" placeholder="name@example.com" autoComplete="off" />
      </label>
      <label className="block text-body-sm text-ink">
        Cc (optional)
        <input value={cc} onChange={(e) => setCc(e.target.value)} className="input mt-1.5 h-11 w-full" autoComplete="off" />
      </label>
      <label className="block text-body-sm text-ink">
        Subject
        <input value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={200} className="input mt-1.5 h-11 w-full" />
      </label>
      <label className="block text-body-sm text-ink">
        Message
        <textarea value={text} onChange={(e) => setText(e.target.value)} required rows={12} maxLength={50000} className="input mt-1.5 w-full font-sans" />
      </label>
      <WriteHelper
        subject={subject}
        body={text}
        recipientName={m ? (m.from.name || '').split(' ')[0] || undefined : undefined}
        onApply={(v) => {
          setSubject(v.subject.slice(0, 200));
          setText(v.body);
        }}
      />
      {problem && (
        <p role="alert" className="text-body-sm text-fault-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !to.trim() || !subject.trim() || !text.trim()} className="btn btn-primary h-11">
          {busy ? 'Sending…' : 'Send'}
        </button>
        <button type="button" onClick={onCancel} className="btn btn-ghost h-11">
          Cancel
        </button>
      </div>
    </form>
  );
};

const Reader: React.FC<{
  local: string;
  folder: Folder;
  uid: number;
  onBack: () => void;
  onReply: (m: Message) => void;
  onChanged: () => void;
}> = ({ local, folder, uid, onBack, onReply, onChanged }) => {
  const [m, setM] = useState<Message | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setM(null);
    readMessage(local, folder, uid).then(
      (msg) => {
        if (!live) return;
        setM(msg);
        onChanged(); // it is read now: counts change
      },
      (e) => live && setProblem(e.message)
    );
    return () => {
      live = false;
    };
  }, [local, folder, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = async (to: 'Archives' | 'Trash' | 'Junk' | 'INBOX') => {
    try {
      toast.success(await moveMessage(local, folder, uid, to));
      onChanged();
      onBack();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const ticket = async () => {
    try {
      const r = await ticketFromMessage(local, folder, uid);
      toast.success(r.message);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const unread = async () => {
    try {
      await flagMessage(local, folder, uid, 'unseen');
      onChanged();
      onBack();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (problem) return <p className="text-body-sm text-fault-ink">{problem}</p>;
  if (!m) return <p className="text-body-sm text-ink-muted">Opening…</p>;

  return (
    <article aria-labelledby="mail-subject">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className="btn btn-ghost btn-sm h-11">
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" /> {FOLDER_LABEL[folder]}
        </button>
        {folder !== 'Sent' && (
          <button type="button" onClick={() => onReply(m)} className="btn btn-primary btn-sm h-11">
            <Reply className="mr-1.5 h-4 w-4" aria-hidden="true" /> Reply
          </button>
        )}
        {folder !== 'Archives' && folder !== 'Sent' && (
          <button type="button" onClick={() => move('Archives')} className="btn btn-outline btn-sm h-11">
            <Archive className="mr-1.5 h-4 w-4" aria-hidden="true" /> Archive
          </button>
        )}
        {folder === 'INBOX' && (
          <button type="button" onClick={ticket} className="btn btn-outline btn-sm h-11">
            <Ticket className="mr-1.5 h-4 w-4" aria-hidden="true" /> Make a ticket
          </button>
        )}
        <button type="button" onClick={unread} className="btn btn-ghost btn-sm h-11">
          <Mail className="mr-1.5 h-4 w-4" aria-hidden="true" /> Mark unread
        </button>
        {folder === 'Junk' || folder === 'Trash' || folder === 'Archives' ? (
          <button type="button" onClick={() => move('INBOX')} className="btn btn-ghost btn-sm h-11">
            <InboxIcon className="mr-1.5 h-4 w-4" aria-hidden="true" /> Back to Inbox
          </button>
        ) : (
          folder !== 'Sent' && (
            <button type="button" onClick={() => move('Junk')} className="btn btn-ghost btn-sm h-11">
              Junk
            </button>
          )
        )}
        {folder !== 'Trash' && (
          <button type="button" onClick={() => move('Trash')} className="btn btn-ghost btn-sm h-11 text-fault-ink">
            <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Trash
          </button>
        )}
      </div>

      <h2 id="mail-subject" className="mt-4 text-heading text-ink">
        {m.subject}
      </h2>
      <div className="mt-2 space-y-0.5 text-body-sm">
        <p className="text-ink">
          {m.from.name && <span className="font-medium">{m.from.name} </span>}
          <span className="font-mono text-ink-muted">&lt;{m.from.email}&gt;</span>
        </p>
        <p className="text-ink-muted">
          to {m.to.map((a) => a.email).join(', ')}
          {m.cc.length > 0 && ` · cc ${m.cc.map((a) => a.email).join(', ')}`} · {m.date}
        </p>
        {m.person && !m.person.staff && (
          <p className="text-ink-muted">
            Has an account:{' '}
            <Link to={`/people/${m.person._id}`} className="text-lumen-ink underline-offset-2 hover:underline">
              {m.person.name} ({m.person.role === 'technician' ? 'provider' : m.person.role})
            </Link>
          </p>
        )}
      </div>

      {m.tooBig ? (
        <p className="mt-4 text-body-sm text-warn-ink">This email is {kb(m.size)}, too big to open here. Open it in a mail app.</p>
      ) : (
        <pre className="mt-4 whitespace-pre-wrap break-words rounded-md border border-line bg-surface-100 p-4 font-sans text-body-sm text-ink">{m.text || '(no text)'}</pre>
      )}
      {m.cut && <p className="mt-2 text-caption text-ink-muted">The rest of this long email is not shown.</p>}

      {m.attachments.length > 0 && (
        <ul className="mt-4 space-y-1">
          {m.attachments.map((a) => (
            <li key={a.n}>
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-2 text-body-sm text-lumen-ink hover:underline"
                onClick={() => downloadAttachment(local, folder, uid, a.n, a.name).catch((e) => toast.error(e.message))}
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" /> {a.name} <span className="font-mono text-ink-muted">{kb(a.size)}</span>
              </button>
            </li>
          ))}
          <li className="text-caption text-ink-muted">Attachments download; open them only if you expected them.</li>
        </ul>
      )}
    </article>
  );
};

type View = { kind: 'list' } | { kind: 'read'; uid: number } | { kind: 'compose'; reply?: Message };

const Inbox: React.FC<{ onCount?: (n: number) => void }> = ({ onCount }) => {
  const [boxes, setBoxes] = useState<MailboxSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [local, setLocal] = useState<string>('');
  const [folder, setFolder] = useState<Folder>('INBOX');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<MessagePage | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });

  const refreshBoxes = useCallback(async () => {
    try {
      const b = await loadMailboxes();
      setBoxes(b);
      setLocal((cur) => cur || b[0]?.local || '');
      onCount?.(b.reduce((n, x) => n + x.unseen, 0));
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, [onCount]);

  const refreshList = useCallback(async () => {
    if (!local) return;
    setData(null);
    try {
      setData(await listMessages(local, folder, page));
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, [local, folder, page]);

  useEffect(() => {
    refreshBoxes();
  }, [refreshBoxes]);
  useEffect(() => {
    if (view.kind === 'list') refreshList();
  }, [refreshList, view.kind]);

  if (problem && !boxes) return <p className="text-body-sm text-fault-ink">{problem}</p>;
  if (!boxes) return <p className="text-body-sm text-ink-muted">Loading mailboxes…</p>;
  if (!boxes.length) return <p className="text-body-sm text-ink-muted">No mailbox is open to you.</p>;
  const box = boxes.find((b) => b.local === local) || boxes[0];

  return (
    <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
      <nav aria-label="Mailboxes and folders" className="space-y-4">
        <button type="button" onClick={() => setView({ kind: 'compose' })} className="btn btn-primary h-11 w-full">
          <PenSquare className="mr-2 h-4 w-4" aria-hidden="true" /> New email
        </button>
        {boxes.map((b) => (
          <div key={b.local}>
            <p className="truncate font-mono text-caption text-ink-muted" title={b.address}>
              {b.address}
            </p>
            {b.problem ? (
              <p className="mt-1 text-caption text-fault-ink">{b.problem}</p>
            ) : (
              <ul className="mt-1">
                {SHOWN.map((f) => {
                  const c = b.folders.find((x) => x.name === f);
                  const on = b.local === box.local && f === folder;
                  return (
                    <li key={f}>
                      <button
                        type="button"
                        aria-current={on ? 'page' : undefined}
                        onClick={() => {
                          setLocal(b.local);
                          setFolder(f);
                          setPage(1);
                          setView({ kind: 'list' });
                        }}
                        className={clsx(
                          'flex min-h-10 w-full items-center justify-between rounded-sm px-2 text-left text-body-sm',
                          on ? 'bg-surface-300 text-ink' : 'text-ink-muted hover:bg-surface-200 hover:text-ink'
                        )}
                      >
                        <span>{FOLDER_LABEL[f]}</span>
                        {f === 'INBOX' && c && c.unseen > 0 && <span className="font-mono text-caption text-lumen-ink">{c.unseen}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </nav>

      <section aria-live="polite">
        {view.kind === 'compose' ? (
          <Compose
            local={box.local}
            address={box.address}
            boxes={boxes}
            reply={view.reply ? { message: view.reply, folder } : undefined}
            onDone={() => {
              setView({ kind: 'list' });
              refreshBoxes();
            }}
            onCancel={() => setView(view.reply ? { kind: 'read', uid: view.reply.uid } : { kind: 'list' })}
          />
        ) : view.kind === 'read' ? (
          <Reader
            local={box.local}
            folder={folder}
            uid={view.uid}
            onBack={() => setView({ kind: 'list' })}
            onReply={(m) => setView({ kind: 'compose', reply: m })}
            onChanged={refreshBoxes}
          />
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-heading">
                {FOLDER_LABEL[folder]} <span className="font-mono text-caption text-ink-muted">{box.address}</span>
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm h-11"
                onClick={() => {
                  refreshBoxes();
                  refreshList();
                }}
              >
                <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" /> Refresh
              </button>
            </div>
            {!data ? (
              <p className="text-body-sm text-ink-muted">Loading…</p>
            ) : data.messages.length === 0 ? (
              <p className="text-body-sm text-ink-muted">Nothing here.</p>
            ) : (
              <>
                <ul className="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface-100">
                  {data.messages.map((m) => (
                    <li key={m.uid}>
                      <button
                        type="button"
                        onClick={() => setView({ kind: 'read', uid: m.uid })}
                        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-200"
                      >
                        {m.seen ? <MailOpen className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" aria-label="Read" /> : <Mail className="mt-0.5 h-4 w-4 shrink-0 text-lumen-ink" aria-label="Unread" />}
                        <span className="min-w-0 flex-1">
                          <span className={clsx('block truncate text-body-sm', m.seen ? 'text-ink-muted' : 'font-semibold text-ink')}>
                            {folder === 'Sent' ? `To ${m.to.map(who).join(', ')}` : who(m.from)}
                          </span>
                          <span className={clsx('block truncate text-body-sm', m.seen ? 'text-ink-muted' : 'text-ink')}>{m.subject}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-caption text-ink-muted">
                          {m.flagged && <Flag className="h-3.5 w-3.5 text-warn-ink" aria-label="Flagged" />}
                          {m.answered && <Reply className="h-3.5 w-3.5" aria-label="Answered" />}
                          {when(m.date)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {data.pages > 1 && (
                  <nav className="mt-4 flex items-center gap-3" aria-label="Pages">
                    <button type="button" className="btn btn-outline btn-sm h-11" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                      Newer
                    </button>
                    <span className="font-mono text-caption text-ink-muted">
                      {page} / {data.pages}
                    </span>
                    <button type="button" className="btn btn-outline btn-sm h-11" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
                      Older
                    </button>
                  </nav>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
};

export default Inbox;
