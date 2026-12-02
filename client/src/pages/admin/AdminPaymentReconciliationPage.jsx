import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { formatPrice } from '../../utils/format.js';

export default function AdminPaymentReconciliationPage() {
  const [intents, setIntents] = useState([]);
  const [references, setReferences] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setIntents((await api('/payments/admin/payment-intents/pending')).intents || []); }
    catch (err) { setError(err.message || 'Could not load pending sessions'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const confirmFailure = async (intentId) => {
    const confirmationReference = references[intentId]?.trim();
    if (!confirmationReference) return setError('Enter the payment provider failure reference after confirming the failed status.');
    setError('');
    setNotice('');
    try {
      await api(`/payments/admin/payment-intents/${intentId}/confirm-failure`, {
        method: 'POST', body: JSON.stringify({ confirmationReference }),
      });
      setNotice('Failure recorded and any coupon reservation released.');
      await reload();
    } catch (err) { setError(err.message || 'Could not record failure'); }
  };

  return <section className="mx-auto max-w-5xl p-6">
    <h1 className="text-2xl font-semibold">Payment reconciliation</h1>
    <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      This page does not contact the payment provider. Confirm the payment status in the provider dashboard before marking a session failed. Releasing a reservation when payment succeeded can leave a paid order unrecorded.
    </p>
    {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="mt-4 text-sm text-green-700">{notice}</p>}
    {loading ? <p className="mt-6">Loading…</p> : intents.length === 0 ? <p className="mt-6">No pending payment sessions.</p> : <div className="mt-6 space-y-4">
      {intents.map((intent) => <article key={intent._id} className="rounded-xl border border-neutral-200 bg-white p-5">
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p><strong>Session:</strong> {intent._id}</p>
          <p><strong>Provider order:</strong> {intent.razorpayOrderId}</p>
          <p><strong>Amount:</strong> {formatPrice(intent.total)}</p>
          <p><strong>Coupon:</strong> {intent.couponCode || 'None'} ({intent.couponReservationStatus})</p>
          <p><strong>Created:</strong> {new Date(intent.createdAt).toLocaleString()}</p>
        </div>
        <label className="mt-4 block text-sm">Failure confirmation reference
          <input className="input-field mt-1" maxLength={160} value={references[intent._id] || ''} onChange={(e) => setReferences((prev) => ({ ...prev, [intent._id]: e.target.value }))} placeholder="Provider dashboard reference or case ID" />
        </label>
        <button type="button" className="mt-3 rounded bg-red-800 px-4 py-2 text-sm text-white" onClick={() => confirmFailure(intent._id)}>
          Confirm failure and release reservation
        </button>
      </article>)}
    </div>}
  </section>;
}
