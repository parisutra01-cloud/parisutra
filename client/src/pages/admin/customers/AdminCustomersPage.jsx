import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../../api/client.js';
import { formatPrice } from '../../../utils/format.js';
import { customersToCsvRows } from '../../../utils/adminCustomersCsv.js';
import AdminIcon from '../../../components/admin/AdminIcons.jsx';

function formatWhen(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

export default function AdminCustomersPage() {
  const outletCtx = useOutletContext() || {};
  const globalSearch = outletCtx.globalSearch || '';

  const [customers, setCustomers] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const loadingRef = useRef(false);

  const [active, setActive] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2500);
  };

  // Prefer the page search box; fall back to the admin header search.
  const effectiveQ = (appliedSearch || globalSearch || '').trim();

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (page > 1) params.set('page', String(page));
    if (limit !== 20) params.set('limit', String(limit));
    if (effectiveQ) params.set('q', effectiveQ);
    const qs = params.toString();
    try {
      const data = await api(`/users${qs ? `?${qs}` : ''}`);
      setCustomers(data.customers || []);
      setPagination(data.pagination || null);
      setLoaded(true);
    } catch (err) {
      setError(err.message || 'Customers could not be loaded.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [page, limit, effectiveQ]);

  useEffect(() => { load(); }, [load]);

  const applySearch = (e) => {
    e?.preventDefault?.();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const openDetail = async (id, { edit = false } = {}) => {
    if (detailLoading) return;
    setDetailLoading(true);
    setDetailError('');
    setSaveError('');
    setEditing(edit);
    setActive(null);
    try {
      const data = await api(`/users/${id}`);
      setActive(data.customer);
      setEditName(data.customer.name || '');
      setEditPhone(data.customer.phone || '');
    } catch (err) {
      setDetailError(err.message || 'Customer could not be loaded.');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    if (saving) return;
    setActive(null);
    setEditing(false);
    setDetailError('');
    setSaveError('');
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    if (!active || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const data = await api(`/users/${active.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName, phone: editPhone }),
      });
      setActive(data.customer);
      setEditing(false);
      setCustomers((prev) => prev.map((c) => (c.id === data.customer.id
        ? { ...c, name: data.customer.name, phone: data.customer.phone, updatedAt: data.customer.updatedAt }
        : c)));
      showToast('Customer updated.');
    } catch (err) {
      setSaveError(err.message || 'The customer could not be updated.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    if (exporting || loadingRef.current) return;
    setExporting(true);
    try {
      const all = [];
      let nextPage = 1;
      let pages = 1;
      do {
        const params = new URLSearchParams();
        params.set('page', String(nextPage));
        params.set('limit', '100');
        if (effectiveQ) params.set('q', effectiveQ);
        const data = await api(`/users?${params.toString()}`);
        all.push(...(data.customers || []));
        pages = data.pagination?.pages || 1;
        nextPage += 1;
      } while (nextPage <= pages);
      const csv = customersToCsvRows(all);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'parisutra-customers.csv';
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${all.length} customer${all.length === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(err.message || 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const pages = pagination?.pages || 1;
  const total = pagination?.total ?? 0;

  return (
    <div className="text-[#1E3A5F]" data-testid="customers-page">
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-[#1E3A5F] px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
          {toastMsg}
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[12px] text-[#4A6B8C] mb-3">
        <AdminIcon name="chevron-right" size={12} className="text-[#7A93AC]" />
        <Link to="/admin/customers" className="hover:text-[#B8294B] transition-colors">Customers</Link>
        <AdminIcon name="chevron-right" size={12} className="text-[#7A93AC]" />
        <span className="text-[#1E3A5F] font-medium">All Customers</span>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-[24px] font-bold text-[#B8294B] leading-tight" style={{ fontFamily: 'Georgia, serif' }}>
            All Customers
          </h1>
          <p className="text-[12.5px] text-[#4A6B8C] mt-0.5">
            Accounts with role customer. Total spent counts only orders with payment status paid.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting || loading}
          className="inline-flex items-center gap-2 bg-white hover:bg-[#FDF2F4] text-[#B8294B] border border-[#E5B8C5] text-[12.5px] font-semibold px-4 py-2.5 rounded-lg disabled:opacity-50"
        >
          <AdminIcon name="download" size={15} />
          <span>{exporting ? 'Exporting…' : 'Export Customers'}</span>
        </button>
      </div>

      {loaded && !error && (
        <p className="text-[13px] text-[#4A6B8C] mb-3" data-testid="customers-total">
          {total} customer{total === 1 ? '' : 's'}
          {effectiveQ ? ` matching “${effectiveQ}”` : ''}
        </p>
      )}

      <div className="bg-white rounded-xl border border-[#F2E2E6] p-4 shadow-2xs">
        <form onSubmit={applySearch} className="flex flex-wrap items-center gap-2.5 mb-4">
          <div className="relative flex-1 min-w-[230px]">
            <AdminIcon name="search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, email, or phone…"
              aria-label="Search customers"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E5E7EB] text-[12px] text-[#1E3A5F] placeholder:text-[#7A93AC] focus:outline-none focus:border-[#D4A3B0]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 rounded-lg border border-[#F0D0D8] bg-[#FDF6F8] text-[#B8294B] text-[12px] font-semibold disabled:opacity-50"
          >
            Search
          </button>
          {(appliedSearch || searchInput) && (
            <button
              type="button"
              disabled={loading}
              onClick={() => { setSearchInput(''); setAppliedSearch(''); setPage(1); }}
              className="px-3.5 py-2 rounded-lg border border-[#E5E7EB] text-[12px] font-semibold text-[#4A6B8C]"
            >
              Clear
            </button>
          )}
        </form>

        {loading && (
          <p role="status" data-testid="customers-loading" className="text-[13px] text-[#8C7076]">Loading customers…</p>
        )}
        {error && (
          <div role="alert" data-testid="customers-error" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <p>Could not load customers: {error}</p>
            <button
              type="button"
              data-testid="customers-retry"
              className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold"
              disabled={loading}
              onClick={load}
            >
              {loading ? 'Loading…' : 'Try again'}
            </button>
          </div>
        )}

        {loaded && !error && customers.length === 0 && (
          <p className="text-[13px] text-[#8C7076]" data-testid="customers-empty">No customers found.</p>
        )}

        {customers.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FDF8F9] border-y border-[#F3E5E8] text-[11.5px] font-semibold text-[#1E3A5F]">
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Contact</th>
                  <th className="py-2.5 px-3 text-center">Orders</th>
                  <th className="py-2.5 px-3">Total spent (paid)</th>
                  <th className="py-2.5 px-3">Last order</th>
                  <th className="py-2.5 px-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EAEB] text-[12px]">
                {customers.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FDF8F9]/70" data-testid="customer-row">
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#1E3A5F]">{item.name}</p>
                      <p className="text-[11px] text-[#6C849D]">Joined {formatWhen(item.createdAt)}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="text-[#4A6B8C] text-[11.5px]">{item.email}</p>
                      <p className="text-[#6C849D] text-[11px] mt-0.5">{item.phone || '—'}</p>
                    </td>
                    <td className="py-3 px-3 text-center font-semibold">{item.orderCount}</td>
                    <td className="py-3 px-3 font-semibold">{formatPrice(item.totalSpent)}</td>
                    <td className="py-3 px-3 text-[#4A6B8C] text-[11.5px] whitespace-nowrap">{formatWhen(item.lastOrderAt)}</td>
                    <td className="py-3 px-3">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          title="View customer"
                          disabled={detailLoading}
                          onClick={() => openDetail(item.id)}
                          className="w-7 h-7 rounded-md border border-[#F3E2E6] bg-[#FDF8F9] hover:bg-[#FCE8EE] flex items-center justify-center disabled:opacity-50"
                        >
                          <AdminIcon name="eye" size={13.5} />
                        </button>
                        <button
                          type="button"
                          title="Edit name and phone"
                          disabled={detailLoading}
                          onClick={() => openDetail(item.id, { edit: true })}
                          className="w-7 h-7 rounded-md border border-[#F3E2E6] bg-[#FDF8F9] hover:bg-[#FCE8EE] flex items-center justify-center disabled:opacity-50"
                        >
                          <AdminIcon name="edit" size={13.5} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 mt-2 border-t border-[#F4EAEB] text-[12px] text-[#4A6B8C]">
            <span>
              Showing {(pagination.page - 1) * pagination.limit + 1} – {Math.min(pagination.page * pagination.limit, total)} of {total}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={loading || page <= 1}
                onClick={() => setPage((n) => Math.max(1, n - 1))}
                className="w-7 h-7 rounded-md border border-[#E5E7EB] flex items-center justify-center disabled:opacity-40"
              >
                <AdminIcon name="chevron-left" size={13} />
              </button>
              <span className="px-2">Page {pagination.page} of {pages}</span>
              <button
                type="button"
                disabled={loading || page >= pages}
                onClick={() => setPage((n) => n + 1)}
                className="w-7 h-7 rounded-md border border-[#E5E7EB] flex items-center justify-center disabled:opacity-40"
              >
                <AdminIcon name="chevron-right" size={13} />
              </button>
            </div>
            <select
              aria-label="Rows per page"
              value={String(limit)}
              disabled={loading}
              onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }}
              className="appearance-none bg-white border border-[#E5E7EB] rounded-lg pl-3 pr-7 py-1.5 text-[11.5px] font-medium"
            >
              <option value="10">10 per page</option>
              <option value="20">20 per page</option>
              <option value="50">50 per page</option>
              <option value="100">100 per page</option>
            </select>
          </div>
        )}
      </div>

      {(active || detailLoading || detailError) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" data-testid="customer-detail">
          <div className="w-full max-w-md rounded-2xl border border-[#F2E2E6] bg-white p-5 shadow-xl">
            {detailLoading && <p className="text-sm text-[#6C849D]">Loading customer…</p>}
            {detailError && !active && (
              <div>
                <p className="text-sm text-red-700">{detailError}</p>
                <button type="button" className="mt-3 text-xs font-semibold text-[#B8294B]" onClick={closeDetail}>Close</button>
              </div>
            )}
            {active && (
              <>
                <div className="flex items-center justify-between border-b border-[#F3E5E8] pb-3 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-[#1E3A5F]">{active.name}</h3>
                    <p className="text-xs text-[#6C849D]">{active.email}</p>
                  </div>
                  <button type="button" onClick={closeDetail} disabled={saving} className="text-[#64748B] hover:text-[#B8294B] text-sm font-bold">✕</button>
                </div>

                {editing ? (
                  <form onSubmit={saveEdit} className="space-y-3 text-xs">
                    <p className="text-[#6C849D]">Only name and phone can be changed here. Email and role stay as stored.</p>
                    <label className="block">
                      <span className="text-[#6C849D]">Name</span>
                      <input
                        required
                        maxLength={120}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[12px]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[#6C849D]">Phone</span>
                      <input
                        maxLength={30}
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[12px]"
                      />
                    </label>
                    {saveError && <p className="text-red-700">{saveError}</p>}
                    <div className="flex justify-end gap-2 pt-2">
                      <button type="button" disabled={saving} onClick={() => { setEditing(false); setSaveError(''); }} className="rounded-lg border px-3 py-2 font-semibold">Cancel</button>
                      <button type="submit" disabled={saving} className="rounded-lg bg-[#B8294B] px-4 py-2 font-semibold text-white disabled:opacity-50">
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-[#F8EEF0]">
                      <span className="text-[#6C849D]">Phone</span>
                      <span className="font-semibold">{active.phone || '—'}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-[#F8EEF0]">
                      <span className="text-[#6C849D]">Orders</span>
                      <span className="font-semibold">{active.orderCount}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-[#F8EEF0]">
                      <span className="text-[#6C849D]">Total spent (paid)</span>
                      <span className="font-semibold">{formatPrice(active.totalSpent)}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-[#F8EEF0]">
                      <span className="text-[#6C849D]">Last order</span>
                      <span className="font-semibold">{formatWhen(active.lastOrderAt)}</span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-[#6C849D]">Joined</span>
                      <span className="font-semibold">{formatWhen(active.createdAt)}</span>
                    </div>
                    {Array.isArray(active.addresses) && active.addresses.length > 0 && (
                      <div className="pt-2 border-t border-[#F8EEF0]">
                        <p className="text-[#6C849D] mb-1">Addresses (read-only)</p>
                        <ul className="space-y-1">
                          {active.addresses.map((a) => (
                            <li key={a.id || `${a.line1}-${a.pincode}`} className="text-[#1E3A5F]">
                              {[a.fullName, a.line1, a.city, a.state, a.pincode].filter(Boolean).join(', ')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="mt-5 flex justify-end gap-2">
                      <button type="button" onClick={() => setEditing(true)} className="rounded-lg border px-3 py-2 font-semibold">Edit</button>
                      <button type="button" onClick={closeDetail} className="rounded-lg bg-[#B8294B] px-4 py-2 font-semibold text-white">Close</button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
