import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../api/client.js';
import { formatPrice } from '../../../utils/format.js';

const STATUS_LABEL = {
  requested: 'Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  received: 'Received',
  refunded: 'Refund recorded',
};

const NEXT = {
  requested: ['approved', 'rejected'],
  approved: ['received', 'rejected'],
  received: ['refunded'],
  rejected: [],
  refunded: [],
};

export default function AdminReturnsPage() {
  const [requests, setRequests] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const loadingRef = useRef(false);
  const [actingId, setActingId] = useState('');
  const [actionError, setActionError] = useState('');
  const [amounts, setAmounts] = useState({});

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (page > 1) params.set('page', String(page));
    if (status !== 'all') params.set('status', status);
    const qs = params.toString();
    try {
      const data = await api(`/returns${qs ? `?${qs}` : ''}`);
      setRequests(data.requests || []);
      setPagination(data.pagination || null);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'The return requests could not be loaded.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => { load(); }, [load]);

  const update = async (id, body) => {
    if (actingId) return;
    setActingId(id);
    setActionError('');
    try {
      await api(`/returns/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await load();
    } catch (err) {
      setActionError(err.message || 'The return could not be updated.');
    } finally {
      setActingId('');
    }
  };

  const pages = pagination?.pages || 1;

  return (
    <div className="space-y-5" data-testid="returns-page">
      <div>
        <div className="flex items-center gap-1.5 text-[12px] text-[#8C7076] mb-1.5">
          <Link to="/admin/orders" className="hover:text-[#A91D48]">Orders</Link>
          <span>/</span>
          <span>Return & Refunds</span>
        </div>
        <h1 className="text-[22px] font-bold text-[#8E1838]" style={{ fontFamily: "'Playfair Display', Georgia, serif" }}>
          Return & Refunds
        </h1>
        <p className="text-[12.5px] text-[#7A6268] mt-0.5">Requests stored for delivered orders. A recorded refund is an admin note, not a money transfer.</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="text-[12px] font-semibold text-[#4A3439]">
          Status
          <select
            aria-label="Filter returns by status"
            className="ml-2 rounded-lg border border-[#E6D3D8] bg-white px-2 py-1.5 text-[12.5px]"
            value={status}
            disabled={loading}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          >
            <option value="all">All</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>

      {loading && <p role="status" data-testid="returns-loading" className="text-[13px] text-[#8C7076]">Loading return requests…</p>}
      {error && (
        <div role="alert" data-testid="returns-error" className="max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>Could not load return requests: {error}</p>
          <button type="button" data-testid="returns-retry" className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold" disabled={loading} onClick={load}>
            {loading ? 'Loading…' : 'Try again'}
          </button>
        </div>
      )}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}

      {loaded && !error && requests.length === 0 && (
        <p className="text-[13px] text-[#8C7076]" data-testid="returns-empty">No return requests yet.</p>
      )}

      <ul className="space-y-3">
        {requests.map((row) => {
          const busy = actingId === row._id;
          const order = row.order || {};
          const next = NEXT[row.status] || [];
          return (
            <li key={row._id} className="rounded-2xl border border-[#EFE0E4] bg-white p-4 text-[13px]" data-testid="return-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#2C1E21]">Order #{order.orderNumber || '—'}</p>
                  <p className="text-[12px] text-[#8C7076]">{order.customerName || row.user?.name || 'Customer'}</p>
                </div>
                <span className="text-[12px] font-semibold text-[#8E1838]">{STATUS_LABEL[row.status] || row.status}</span>
              </div>
              <p className="mt-2 text-[#4A3439]">{row.reason}</p>
              <p className="mt-1 text-[11.5px] text-[#8C7076]">{row.createdAt ? new Date(row.createdAt).toLocaleString('en-IN') : ''}</p>
              {row.refundRecordingStatus === 'recorded' && (
                <p className="mt-2 text-[12px] text-[#4A3439]">
                  Admin-recorded refund: {formatPrice(row.refundAmount)}. No payment was sent from this screen.
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {next.filter((value) => value !== 'refunded').map((value) => (
                  <button
                    key={value}
                    type="button"
                    disabled={busy || loading}
                    onClick={() => update(row._id, { status: value })}
                    className="rounded-lg border border-[#E6D3D8] px-2.5 py-1 text-[12px] font-semibold text-[#4A3439] disabled:opacity-50"
                  >
                    {STATUS_LABEL[value]}
                  </button>
                ))}
                {next.includes('refunded') && (
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const refundAmount = Number(amounts[row._id]);
                      update(row._id, { status: 'refunded', refundAmount });
                    }}
                  >
                    <label className="text-[11.5px] text-[#7A6268]" htmlFor={`refund-${row._id}`}>Record refund amount</label>
                    <input
                      id={`refund-${row._id}`}
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={amounts[row._id] || ''}
                      onChange={(e) => setAmounts((prev) => ({ ...prev, [row._id]: e.target.value }))}
                      className="w-28 rounded-lg border border-[#E6D3D8] px-2 py-1"
                    />
                    <button type="submit" disabled={busy || loading} className="rounded-lg border border-[#8E1838] px-2.5 py-1 text-[12px] font-semibold text-[#8E1838] disabled:opacity-50">
                      Record refund
                    </button>
                  </form>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {pagination && pages > 1 && (
        <div className="flex items-center justify-between text-[12px]">
          <button type="button" disabled={loading || page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))} className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40">Previous</button>
          <span>Page {pagination.page} of {pages}</span>
          <button type="button" disabled={loading || page >= pages} onClick={() => setPage((n) => n + 1)} className="rounded-lg border px-3 py-1.5 font-semibold disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  );
}
