import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../api/client.js';

const STATUS_LABEL = { new: 'Unread', read: 'Read', replied: 'Replied' };
const REPLY_MAX = 5000;

export default function AdminContactMessagesPage() {
  const [messages, setMessages] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [archived, setArchived] = useState('false');
  // QA-13: loading and error states. "No messages yet" is shown only after a successful load.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const loadingRef = useRef(false);
  const [actingId, setActingId] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [replyFor, setReplyFor] = useState('');
  const [replyText, setReplyText] = useState('');

  /** Loads the messages. One list request at a time (QA-13). Defaults stay on /contact with no query. */
  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (page > 1) params.set('page', String(page));
    if (archived !== 'false') params.set('archived', archived);
    const qs = params.toString();
    try {
      const d = await api(`/contact${qs ? `?${qs}` : ''}`);
      setMessages(d.messages || []);
      setPagination(d.pagination || null);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'The messages could not be loaded.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [page, archived]);

  useEffect(() => {
    load();
  }, [load]);

  const runAction = async (id, work) => {
    if (actingId) return;
    setActingId(id);
    setActionError('');
    try {
      await work();
      await load();
    } catch (err) {
      setActionError(err.message || 'The message could not be updated.');
    } finally {
      setActingId('');
    }
  };

  const setStatus = (id, status) => runAction(id, () => api(`/contact/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  }));

  const toggleArchived = (id, value) => runAction(id, () => api(`/contact/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ archived: value }),
  }));

  const remove = (id) => runAction(id, async () => {
    await api(`/contact/${id}`, { method: 'DELETE' });
    setConfirmDeleteId('');
  });

  const saveReply = (id) => runAction(id, async () => {
    await api(`/contact/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ reply: replyText }),
    });
    setReplyFor('');
    setReplyText('');
  });

  const pages = pagination?.pages || 1;

  return (
    <div>
      <Link to="/admin/content" className="text-sm text-maroon">← Content</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-serif text-2xl text-maroon">Contact messages</h2>
        <label className="text-xs font-semibold text-neutral-600">
          Show
          <select
            aria-label="Filter messages by archive"
            data-testid="messages-archive-filter"
            className="ml-2 rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm"
            value={archived}
            disabled={loading}
            onChange={(e) => { setArchived(e.target.value); setPage(1); }}
          >
            <option value="false">Inbox</option>
            <option value="true">Archived</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>
      {loading && <p role="status" data-testid="messages-loading" className="mt-6 text-sm text-neutral-500">Loading messages…</p>}
      {error && (
        <div role="alert" data-testid="messages-error" className="mt-6 max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>Could not load messages: {error}</p>
          <button type="button" data-testid="messages-retry" className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60" disabled={loading} onClick={load}>
            {loading ? 'Loading…' : 'Try again'}
          </button>
        </div>
      )}
      {actionError && <p role="alert" className="mt-4 text-sm text-red-700">{actionError}</p>}
      <ul className="mt-6 space-y-3" aria-busy={loading}>
        {messages.map((m) => {
          const busy = actingId === m._id;
          return (
            <li key={m._id} className="rounded-xl border bg-white p-4 text-sm" data-testid="message-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <strong>{m.name}</strong>
                <span className="text-xs text-neutral-500">{new Date(m.createdAt).toLocaleString()}</span>
              </div>
              <p className="text-neutral-600">{m.email} · {m.subject}</p>
              <p className="mt-1 text-xs font-semibold text-maroon" data-testid="message-status">{STATUS_LABEL[m.status] || m.status}{m.archived ? ' · Archived' : ''}</p>
              <p className="mt-2 text-neutral-700">{m.message}</p>
              {m.reply && (
                <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
                  <p className="text-xs font-semibold text-neutral-600">Saved admin reply — not sent by email</p>
                  <p className="mt-1 text-neutral-800">{m.reply}</p>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {m.status === 'new' ? (
                  <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy || loading} onClick={() => setStatus(m._id, 'read')}>Mark as read</button>
                ) : (
                  <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy || loading} onClick={() => setStatus(m._id, 'new')}>Mark as unread</button>
                )}
                <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy || loading} onClick={() => { setReplyFor(m._id); setReplyText(m.reply || ''); }}>Reply</button>
                <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy || loading} onClick={() => toggleArchived(m._id, !m.archived)}>{m.archived ? 'Unarchive' : 'Archive'}</button>
                {confirmDeleteId === m._id ? (
                  <>
                    <span className="text-xs text-red-800">Delete this message?</span>
                    <button type="button" className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800" disabled={busy} onClick={() => remove(m._id)}>Delete</button>
                    <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy} onClick={() => setConfirmDeleteId('')}>Cancel</button>
                  </>
                ) : (
                  <button type="button" className="rounded-lg border px-2.5 py-1 text-xs font-semibold" disabled={busy || loading} onClick={() => setConfirmDeleteId(m._id)}>Delete</button>
                )}
              </div>
              {replyFor === m._id && (
                <div className="mt-3">
                  <label className="block text-xs font-semibold text-neutral-600" htmlFor={`reply-${m._id}`}>
                    Reply saved on this message. This does not send an email.
                  </label>
                  <textarea
                    id={`reply-${m._id}`}
                    className="mt-1 w-full rounded-lg border px-2 py-1.5"
                    rows={3}
                    maxLength={REPLY_MAX}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                  />
                  <button type="button" className="mt-2 rounded-lg border border-maroon px-2.5 py-1 text-xs font-semibold text-maroon disabled:opacity-60" disabled={busy || !replyText.trim()} onClick={() => saveReply(m._id)}>Save reply</button>
                </div>
              )}
            </li>
          );
        })}
        {loaded && !error && !messages.length && <p className="text-neutral-500">No messages yet.</p>}
      </ul>
      {pagination && pages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-xs">
          <button type="button" className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40" disabled={loading || page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>Previous</button>
          <span>Page {pagination.page} of {pages}</span>
          <button type="button" className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40" disabled={loading || page >= pages} onClick={() => setPage((n) => n + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
