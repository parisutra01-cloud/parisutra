import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../api/client.js';

export default function AdminContactMessagesPage() {
  const [messages, setMessages] = useState([]);
  // QA-13: loading and error states. "No messages yet" is shown only after a successful load.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const loadingRef = useRef(false);

  /** Loads the messages (GET /api/contact, the only admin action the API offers). One request at a time. */
  const load = async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const d = await api('/contact');
      setMessages(d.messages || []);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'The messages could not be loaded.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <Link to="/admin/content" className="text-sm text-maroon">← Content</Link>
      <h2 className="mt-2 font-serif text-2xl text-maroon">Contact messages</h2>
      {loading && <p role="status" data-testid="messages-loading" className="mt-6 text-sm text-neutral-500">Loading messages…</p>}
      {error && (
        <div role="alert" data-testid="messages-error" className="mt-6 max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>Could not load messages: {error}</p>
          <button type="button" data-testid="messages-retry" className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60" disabled={loading} onClick={load}>
            {loading ? 'Loading…' : 'Try again'}
          </button>
        </div>
      )}
      <ul className="mt-6 space-y-3" aria-busy={loading}>
        {messages.map((m) => (
          <li key={m._id} className="rounded-xl border bg-white p-4 text-sm">
            <div className="flex justify-between">
              <strong>{m.name}</strong>
              <span className="text-xs text-neutral-500">{new Date(m.createdAt).toLocaleString()}</span>
            </div>
            <p className="text-neutral-600">{m.email} · {m.subject}</p>
            <p className="mt-2 text-neutral-700">{m.message}</p>
          </li>
        ))}
        {loaded && !error && !messages.length && <p className="text-neutral-500">No messages yet.</p>}
      </ul>
    </div>
  );
}
