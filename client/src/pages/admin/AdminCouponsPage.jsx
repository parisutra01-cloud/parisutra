import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import AdminIcon from '../../components/admin/AdminIcons.jsx';
import { formatPrice } from '../../utils/format.js';

const EMPTY_FORM = {
  code: '',
  type: 'percent',
  value: 10,
  minSubtotal: 0,
  maxDiscount: '',
  startsAt: '',
  endsAt: '',
  maxUses: '',
  maxUsesPerUser: 1,
  isActive: true,
  description: '',
};

export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  // Modal / Drawer state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionSuccess, setActionSuccess] = useState('');
  const [copiedCode, setCopiedCode] = useState('');

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams();
      if (search.trim()) query.set('q', search.trim().toUpperCase());
      if (statusFilter === 'active') query.set('active', 'true');
      if (statusFilter === 'inactive') query.set('active', 'false');
      query.set('limit', '100');

      const res = await api(`/coupons?${query.toString()}`);
      setCoupons(res.coupons || []);
    } catch (err) {
      setError(err.message || 'Failed to load coupons');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  const showNotice = (msg) => {
    setActionSuccess(msg);
    setTimeout(() => setActionSuccess(''), 3000);
  };

  const handleCopy = (code) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(''), 2000);
  };

  const openCreateModal = () => {
    setEditingCoupon(null);
    setFormData(EMPTY_FORM);
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (coupon) => {
    setEditingCoupon(coupon);
    setFormData({
      code: coupon.code,
      type: coupon.type,
      value: coupon.value,
      minSubtotal: coupon.minSubtotal || 0,
      maxDiscount: coupon.maxDiscount != null ? coupon.maxDiscount : '',
      startsAt: coupon.startsAt ? new Date(coupon.startsAt).toISOString().slice(0, 10) : '',
      endsAt: coupon.endsAt ? new Date(coupon.endsAt).toISOString().slice(0, 10) : '',
      maxUses: coupon.maxUses != null ? coupon.maxUses : '',
      maxUsesPerUser: coupon.maxUsesPerUser != null ? coupon.maxUsesPerUser : 1,
      isActive: coupon.isActive,
      description: coupon.description || '',
    });
    setFormError('');
    setIsModalOpen(true);
  };

  const handleToggleActive = async (coupon) => {
    try {
      const updated = await api(`/coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !coupon.isActive }),
      });
      setCoupons((prev) => prev.map((c) => (c.id === coupon.id ? updated.coupon : c)));
      showNotice(`Coupon ${coupon.code} is now ${updated.coupon.isActive ? 'Active' : 'Inactive'}.`);
    } catch (err) {
      setError(err.message || 'Could not update coupon status');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);

    const payload = {
      code: formData.code.trim().toUpperCase(),
      type: formData.type,
      value: Number(formData.value),
      minSubtotal: Number(formData.minSubtotal) || 0,
      maxDiscount: formData.type === 'percent' && formData.maxDiscount !== '' ? Number(formData.maxDiscount) : null,
      startsAt: formData.startsAt ? new Date(formData.startsAt).toISOString() : null,
      endsAt: formData.endsAt ? new Date(formData.endsAt).toISOString() : null,
      maxUses: formData.maxUses !== '' ? Number(formData.maxUses) : null,
      maxUsesPerUser: formData.maxUsesPerUser !== '' ? Number(formData.maxUsesPerUser) : 1,
      isActive: Boolean(formData.isActive),
      description: formData.description.trim(),
    };

    try {
      if (editingCoupon) {
        const res = await api(`/coupons/${editingCoupon.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setCoupons((prev) => prev.map((c) => (c.id === editingCoupon.id ? res.coupon : c)));
        showNotice(`Coupon ${res.coupon.code} updated successfully.`);
      } else {
        const res = await api('/coupons', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setCoupons((prev) => [res.coupon, ...prev]);
        showNotice(`Coupon ${res.coupon.code} created successfully.`);
      }
      setIsModalOpen(false);
    } catch (err) {
      setFormError(err.message || 'Failed to save coupon');
    } finally {
      setSaving(false);
    }
  };

  // Filter in-memory for type
  const filteredCoupons = coupons.filter((c) => {
    if (typeFilter !== 'all' && c.type !== typeFilter) return false;
    return true;
  });

  const totalCoupons = coupons.length;
  const activeCoupons = coupons.filter((c) => c.isActive).length;
  const totalUses = coupons.reduce((sum, c) => sum + (c.usageCount || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3A5F]">Coupons & Offers</h1>
          <p className="mt-1 text-sm text-[#7A6268]">
            Manage discount codes, checkout validation rules, and usage restrictions.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B01634] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#8E1029] focus:outline-none focus:ring-2 focus:ring-[#B01634]/50"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          Create Coupon
        </button>
      </div>

      {/* Success Notification */}
      {actionSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-sm animate-fade-in">
          ✓ {actionSuccess}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#F0D5D9] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#7A6268]">Total Coupons</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDF2F4] text-[#B01634]">
              <AdminIcon name="coupons" className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1E3A5F]">{totalCoupons}</div>
        </div>

        <div className="rounded-2xl border border-[#F0D5D9] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#7A6268]">Active Campaigns</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-600">{activeCoupons}</div>
        </div>

        <div className="rounded-2xl border border-[#F0D5D9] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#7A6268]">Total Redemptions</span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1E3A5F]">{totalUses}</div>
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#F0D5D9] bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <input
            type="text"
            placeholder="Search coupon code or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-neutral-200 bg-neutral-50/50 px-4 py-2 text-sm text-[#1E3A5F] placeholder-neutral-400 focus:border-[#B01634] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="inactive">Inactive Only</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
          >
            <option value="all">All Types</option>
            <option value="percent">Percentage (%)</option>
            <option value="fixed">Fixed (₹)</option>
          </select>
        </div>
      </div>

      {/* Main Table */}
      <div className="overflow-hidden rounded-2xl border border-[#F0D5D9] bg-white shadow-xs">
        {loading ? (
          <div className="py-16 text-center text-sm text-neutral-500">Loading coupons…</div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-red-600">{error}</p>
            <button
              type="button"
              onClick={loadCoupons}
              className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
            >
              Try Again
            </button>
          </div>
        ) : filteredCoupons.length === 0 ? (
          <div className="py-16 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF0EE] text-[#B01634]">
              <AdminIcon name="coupons" className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-base font-semibold text-[#1E3A5F]">No coupons found</h3>
            <p className="mt-1 text-xs text-[#7A6268]">
              {search ? 'Try adjusting your search or filters.' : 'Create your first promotional discount coupon code.'}
            </p>
            {!search && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#B01634] px-4 py-2 text-xs font-semibold text-white hover:bg-[#8E1029]"
              >
                + Create Coupon
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#F0D5D9] bg-[#FAF0EE]/60 text-[11px] font-semibold uppercase tracking-wider text-[#7A6268]">
                <tr>
                  <th className="px-5 py-3.5">Code & Description</th>
                  <th className="px-4 py-3.5">Discount Rate</th>
                  <th className="px-4 py-3.5">Min Order</th>
                  <th className="px-4 py-3.5">Usage / Limit</th>
                  <th className="px-4 py-3.5">Validity</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0D5D9]/60">
                {filteredCoupons.map((coupon) => {
                  const isExpired = coupon.endsAt && new Date(coupon.endsAt) < new Date();
                  const isUpcoming = coupon.startsAt && new Date(coupon.startsAt) > new Date();

                  return (
                    <tr key={coupon.id} className="transition hover:bg-neutral-50/70">
                      {/* Code & Description */}
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#B01634] tracking-wide">
                            {coupon.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(coupon.code)}
                            title="Copy code"
                            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 transition"
                          >
                            {copiedCode === coupon.code ? (
                              <span className="text-[10px] font-bold text-emerald-600">Copied!</span>
                            ) : (
                              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                              </svg>
                            )}
                          </button>
                        </div>
                        {coupon.description && (
                          <p className="mt-1 max-w-xs truncate text-[11px] text-neutral-500">
                            {coupon.description}
                          </p>
                        )}
                      </td>

                      {/* Discount Rate */}
                      <td className="px-4 py-4 font-medium text-[#1E3A5F]">
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#FAF0EE] px-2 py-0.5 text-xs font-bold text-[#B01634]">
                          {coupon.type === 'percent' ? `${coupon.value}% OFF` : `₹${coupon.value} FLAT`}
                        </span>
                        {coupon.type === 'percent' && coupon.maxDiscount != null && (
                          <p className="mt-1 text-[10px] text-neutral-500">
                            Cap: up to {formatPrice(coupon.maxDiscount)}
                          </p>
                        )}
                      </td>

                      {/* Min Order */}
                      <td className="px-4 py-4 text-[#1E3A5F]">
                        {coupon.minSubtotal > 0 ? (
                          <span className="font-semibold">{formatPrice(coupon.minSubtotal)}</span>
                        ) : (
                          <span className="text-neutral-400">No minimum</span>
                        )}
                      </td>

                      {/* Usage */}
                      <td className="px-4 py-4">
                        <div className="font-medium text-[#1E3A5F]">
                          <span>{coupon.usageCount || 0}</span>
                          <span className="text-neutral-400"> / {coupon.maxUses != null ? coupon.maxUses : '∞'} uses</span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-neutral-500">
                          {coupon.maxUsesPerUser ? `${coupon.maxUsesPerUser}/user` : 'Unlimited/user'}
                        </p>
                      </td>

                      {/* Validity */}
                      <td className="px-4 py-4 text-[11px] text-[#1E3A5F]">
                        {isExpired ? (
                          <span className="inline-flex items-center rounded-md bg-red-50 px-2 py-0.5 font-semibold text-red-700">
                            Expired
                          </span>
                        ) : isUpcoming ? (
                          <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">
                            Starts {new Date(coupon.startsAt).toLocaleDateString()}
                          </span>
                        ) : coupon.endsAt ? (
                          <span>Until {new Date(coupon.endsAt).toLocaleDateString()}</span>
                        ) : (
                          <span className="text-neutral-500">No expiry</span>
                        )}
                      </td>

                      {/* Status Toggle */}
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(coupon)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold transition ${
                            coupon.isActive
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${coupon.isActive ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                          {coupon.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>

                      {/* Actions */}
                      <td className="px-5 py-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(coupon)}
                            className="rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E3A5F] hover:bg-[#FAF0EE] hover:text-[#B01634] transition"
                          >
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Drawer for Create / Edit */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-fade-in backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
              <h2 className="text-lg font-bold text-[#1E3A5F]">
                {editingCoupon ? `Edit Coupon: ${editingCoupon.code}` : 'Create New Coupon'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {/* Code */}
              <div>
                <label className="block text-xs font-semibold text-[#1E3A5F]">Coupon Code *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. WELCOME10"
                  maxLength={32}
                  value={formData.code}
                  onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })}
                  className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm font-mono uppercase text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-neutral-400">Letters, numbers, hyphens, and underscores only.</p>
              </div>

              {/* Type and Value */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Discount Type *</label>
                  <select
                    value={formData.type}
                    onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  >
                    <option value="percent">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (₹)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">
                    {formData.type === 'percent' ? 'Discount (%) *' : 'Discount Amount (₹) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={formData.type === 'percent' ? 100 : 1000000}
                    step={1}
                    value={formData.value}
                    onChange={(e) => setFormData({ ...formData, value: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>
              </div>

              {/* Max discount cap (only if percent) and Min Subtotal */}
              <div className="grid grid-cols-2 gap-3">
                {formData.type === 'percent' ? (
                  <div>
                    <label className="block text-xs font-semibold text-[#1E3A5F]">Max Discount Cap (₹)</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="e.g. 500 (optional)"
                      value={formData.maxDiscount}
                      onChange={(e) => setFormData({ ...formData, maxDiscount: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                    />
                  </div>
                ) : <div />}

                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Min Cart Value (₹)</label>
                  <input
                    type="number"
                    min={0}
                    placeholder="0 = no minimum"
                    value={formData.minSubtotal}
                    onChange={(e) => setFormData({ ...formData, minSubtotal: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>
              </div>

              {/* Start & End Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Start Date</label>
                  <input
                    type="date"
                    value={formData.startsAt}
                    onChange={(e) => setFormData({ ...formData, startsAt: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Expiry Date</label>
                  <input
                    type="date"
                    value={formData.endsAt}
                    onChange={(e) => setFormData({ ...formData, endsAt: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>
              </div>

              {/* Limits */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Total Max Uses</label>
                  <input
                    type="number"
                    min={1}
                    placeholder="Empty = Unlimited"
                    value={formData.maxUses}
                    onChange={(e) => setFormData({ ...formData, maxUses: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1E3A5F]">Max Uses Per User</label>
                  <input
                    type="number"
                    min={1}
                    value={formData.maxUsesPerUser}
                    onChange={(e) => setFormData({ ...formData, maxUsesPerUser: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                  />
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-semibold text-[#1E3A5F]">Description / Note</label>
                <textarea
                  rows={2}
                  maxLength={200}
                  placeholder="e.g. 10% off on all bridal trims across India"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-[#1E3A5F] focus:border-[#B01634] focus:outline-none"
                />
              </div>

              {/* Active Toggle */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isActiveToggle"
                  checked={formData.isActive}
                  onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })}
                  className="h-4 w-4 rounded text-[#B01634] focus:ring-[#B01634]"
                />
                <label htmlFor="isActiveToggle" className="text-xs font-semibold text-[#1E3A5F] cursor-pointer">
                  Activate coupon immediately
                </label>
              </div>

              {/* Buttons */}
              <div className="flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl border border-neutral-200 px-4 py-2 text-xs font-semibold text-[#1E3A5F] hover:bg-neutral-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#B01634] px-5 py-2 text-xs font-semibold text-white hover:bg-[#8E1029] disabled:opacity-50"
                >
                  {saving ? 'Saving…' : editingCoupon ? 'Update Coupon' : 'Create Coupon'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
