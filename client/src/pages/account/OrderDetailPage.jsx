import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { formatPrice, unitLabel } from '../../utils/format.js';

const RETURN_LABEL = {
  requested: 'Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  received: 'Received',
  refunded: 'Refund recorded',
};

export default function OrderDetailPage() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [returnRequest, setReturnRequest] = useState(null);
  const [reason, setReason] = useState('');
  const [returnError, setReturnError] = useState('');
  const [savingReturn, setSavingReturn] = useState(false);
  const [message, setMessage] = useState('');

  const load = () => api(`/orders/my/${id}`).then((d) => setOrder(d.order));
  const loadReturn = () => api(`/returns/mine?orderId=${id}`)
    .then((d) => setReturnRequest(d.request))
    .catch(() => setReturnRequest(null));

  useEffect(() => {
    load().catch(() => setMessage('Order not found'));
    loadReturn();
  }, [id]);

  const cancel = async () => {
    if (!confirm('Cancel this order?')) return;
    try {
      const { order: updated } = await api(`/orders/my/${id}/cancel`, { method: 'PATCH' });
      setOrder(updated);
    } catch (err) {
      setMessage(err.message);
    }
  };

  const submitReturn = async (e) => {
    e.preventDefault();
    if (savingReturn) return;
    setSavingReturn(true);
    setReturnError('');
    try {
      const { request } = await api('/returns', {
        method: 'POST',
        body: JSON.stringify({ orderId: id, reason }),
      });
      setReturnRequest(request);
      setReason('');
    } catch (err) {
      setReturnError(err.message || 'The return could not be requested.');
    } finally {
      setSavingReturn(false);
    }
  };

  if (message && !order) return <p className="text-red-600">{message}</p>;
  if (!order) return <p>Loading…</p>;

  const openReturn = returnRequest && returnRequest.status !== 'rejected';

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-6">
      <Link to="/account/orders" className="text-sm text-maroon">← Back to orders</Link>
      <h2 className="mt-4 font-serif text-2xl text-maroon">Order #{order.orderNumber}</h2>
      <p className="text-sm capitalize text-neutral-600">Status: {order.status}</p>
      <ul className="mt-6 space-y-4">
        {order.items.map((item, i) => (
          <li key={i} className="flex gap-4 border-b border-neutral-100 pb-4">
            <img src={item.image} alt="" className="h-16 w-16 rounded-lg object-cover" />
            <div>
              <p className="font-medium">{item.title}</p>
              {item.variationLabel && <p className="text-sm text-neutral-600">Option: {item.variationLabel}</p>}
              <p className="text-sm text-neutral-600">
                Qty {item.quantity} · {formatPrice(item.price)} / {unitLabel(item.unit)}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-6 space-y-1 text-sm">
        <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatPrice(order.subtotal)}</dd></div>
        <div className="flex justify-between"><dt>Shipping</dt><dd>{order.shipping ? formatPrice(order.shipping) : 'FREE'}</dd></div>
        <div className="flex justify-between font-semibold text-maroon"><dt>Total</dt><dd>{formatPrice(order.total)}</dd></div>
      </dl>
      {order.shippingAddress && (
        <div className="mt-6 text-sm">
          <h3 className="font-medium">Shipping address</h3>
          <p>{order.shippingAddress.fullName}</p>
          <p>{order.shippingAddress.line1}</p>
          <p>{order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.pincode}</p>
        </div>
      )}
      {['pending', 'processing'].includes(order.status) && (
        <button type="button" className="btn-outline mt-6 text-xs" onClick={cancel}>Cancel order</button>
      )}
      {order.status === 'delivered' && (
        <section className="mt-8 border-t border-neutral-100 pt-6" data-testid="return-request">
          <h3 className="font-medium text-maroon">Return request</h3>
          {returnRequest && (
            <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm">
              <p>Status: <strong>{RETURN_LABEL[returnRequest.status] || returnRequest.status}</strong></p>
              <p className="mt-1 text-neutral-700">{returnRequest.reason}</p>
              {returnRequest.refundRecordingStatus === 'recorded' && (
                <p className="mt-2 text-xs text-neutral-600">
                  Admin-recorded refund: {formatPrice(returnRequest.refundAmount)}. This is a record only. It does not mean the money has been transferred.
                </p>
              )}
            </div>
          )}
          {!openReturn && (
            <form onSubmit={submitReturn} className="mt-3 space-y-2">
              <label className="block text-sm" htmlFor="return-reason">Reason for return</label>
              <textarea
                id="return-reason"
                required
                maxLength={500}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="input-field"
              />
              {returnError && <p className="text-sm text-red-600">{returnError}</p>}
              <button type="submit" className="btn-outline text-xs" disabled={savingReturn}>
                {savingReturn ? 'Sending…' : 'Request return'}
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
