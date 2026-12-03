import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { useLocation } from 'react-router-dom';

const STATUSES = ['new', 'contacted', 'quoted', 'closed'];

export default function AdminWholesalePage() {
  const { pathname } = useLocation();
  const isApplications = pathname.endsWith('/applications');
  const [enquiries, setEnquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [updateError, setUpdateError] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const loadingRef = useRef(false);
  const updatingRef = useRef(false);

  const load = async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const data = await api('/wholesale/enquiries');
      setEnquiries(data.enquiries || []);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'The enquiries could not be loaded.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateStatus = async (id, status) => {
    if (updatingRef.current) return;
    const current = enquiries.find((item) => item._id === id);
    if (!current || current.status === status) return;
    updatingRef.current = true;
    setUpdatingId(id);
    setUpdateError('');
    try {
      const data = await api(`/wholesale/enquiries/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      const saved = data.enquiry?.status || status;
      setEnquiries((list) => list.map((item) => (item._id === id ? { ...item, status: saved } : item)));
    } catch (err) {
      setUpdateError(err.message || 'The status could not be updated.');
    } finally {
      updatingRef.current = false;
      setUpdatingId(null);
    }
  };

  return (
    <div>
      <h2 className="font-serif text-2xl text-maroon">Wholesale {isApplications ? 'applications' : 'enquiries'}</h2>
      {loading && <p role="status" data-testid="enquiries-loading" className="mt-6 text-sm text-neutral-500">Loading enquiries…</p>}
      {error && (
        <div role="alert" data-testid="enquiries-error" className="mt-6 max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>Could not load enquiries: {error}</p>
          <button type="button" data-testid="enquiries-retry" className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60" disabled={loading} onClick={load}>
            {loading ? 'Loading…' : 'Try again'}
          </button>
        </div>
      )}
      {updateError && (
        <div role="alert" data-testid="enquiry-status-error" className="mt-6 max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {updateError}
        </div>
      )}
      <div className="mt-6 space-y-4">
        {enquiries.map((e) => (
          <article key={e._id} className="rounded-xl border border-neutral-200 bg-white p-5 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{e.companyName}</strong>
              <select
                className="rounded border px-2 py-1 text-xs capitalize"
                value={e.status}
                disabled={Boolean(updatingId)}
                onChange={(ev) => updateStatus(e._id, ev.target.value)}
              >
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <p className="text-neutral-600">{e.contactName} · {e.email} · {e.phone}</p>
            {e.city && <p className="mt-1">City: {e.city}</p>}
            {e.businessType && <p className="mt-1">Business type: {e.businessType}</p>}
            {e.productTitle && <p className="mt-1">Product: {e.productTitle}</p>}
            {e.productInterest && <p className="mt-1">Interest: {e.productInterest} {e.quantity && `· Qty: ${e.quantity}`}</p>}
            {e.message && <p className="mt-2 text-neutral-700">{e.message}</p>}
            <p className="mt-2 text-xs text-neutral-400">{new Date(e.createdAt).toLocaleString()}</p>
          </article>
        ))}
        {loaded && !error && !enquiries.length && <p className="text-neutral-500">No enquiries yet.</p>}
      </div>
    </div>
  );
}
