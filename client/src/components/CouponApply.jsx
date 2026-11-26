import { useState } from 'react';
import { api } from '../api/client.js';
import { formatPrice } from '../utils/format.js';

/**
 * Apply / remove coupon against a merchandise subtotal.
 * Server re-validates again at payment prepare.
 */
export default function CouponApply({ subtotal, coupon, onApplied, onCleared }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await api('/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, subtotal }),
      });
      onApplied?.({
        code: data.coupon.code,
        type: data.coupon.type,
        value: data.coupon.value,
        discount: data.discount,
        description: data.coupon.description || '',
        shipping: data.shipping,
        total: data.total,
      });
      setCode('');
    } catch (err) {
      setError(err.message || 'Coupon could not be applied');
    } finally {
      setBusy(false);
    }
  };

  if (coupon?.code) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-sm" data-testid="coupon-applied">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-semibold text-emerald-900">Coupon {coupon.code}</p>
            <p className="text-xs text-emerald-800">Saving {formatPrice(coupon.discount)}</p>
          </div>
          <button
            type="button"
            className="text-xs font-semibold text-maroon underline"
            onClick={() => { setError(''); onCleared?.(); }}
          >
            Remove
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={apply} className="space-y-2" data-testid="coupon-form">
      <label className="block text-xs font-medium text-neutral-600" htmlFor="coupon-code">Apply Coupon</label>
      <div className="flex gap-2">
        <input
          id="coupon-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="Enter code"
          maxLength={32}
          className="input-field flex-1 text-sm uppercase"
          autoComplete="off"
        />
        <button type="submit" disabled={busy || !code.trim()} className="btn-outline text-xs disabled:opacity-50">
          {busy ? '…' : 'Apply'}
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </form>
  );
}
