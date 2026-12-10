import { useShippingSettings } from '../context/StoreSettingsContext.jsx';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { getCartItemKey, useCart } from '../context/CartContext.jsx';
import { formatPrice } from '../utils/format.js';
import PageHero from '../components/PageHero.jsx';
import CouponApply from '../components/CouponApply.jsx';
import { loadRazorpayScript, openRazorpayCheckout } from '../utils/razorpayCheckout.js';

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Puducherry', 'Chandigarh'
];

export default function CheckoutPage() {
  const { shippingForSubtotal, shippingReady, shippingMessage } = useShippingSettings();
  const { user } = useAuth();
  const { items, subtotal, clearCart, coupon, setCoupon, clearCoupon } = useCart();
  const navigate = useNavigate();
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [razorpayEnabled, setRazorpayEnabled] = useState(false);
  const [manual, setManual] = useState({
    fullName: '',
    phone: '',
    line1: '',
    line2: '',
    city: 'Surat',
    state: 'Gujarat',
    pincode: '',
  });
  const [useManual, setUseManual] = useState(true);
  const [saveToAccount, setSaveToAccount] = useState(true);
  const [placing, setPlacing] = useState(false);
  const paymentCompleted = useRef(false);
  const [error, setError] = useState('');

  const shipping = shippingForSubtotal(subtotal);
  const discount = coupon?.discount && subtotal > 0 ? Math.min(coupon.discount, subtotal) : 0;
  const total = subtotal - discount + shipping;

  useEffect(() => {
    api('/payments/config').then((c) => setRazorpayEnabled(c.enabled)).catch(() => setError('Could not load payment settings. Please refresh to retry.'));
  }, []);

  useEffect(() => {
    if (!user) {
      navigate('/login', { state: { from: '/checkout' } });
      return;
    }
    if (!items.length && !paymentCompleted.current) {
      navigate('/cart');
      return;
    }
    api('/users/profile').then((d) => {
      const userAddresses = d.user?.addresses || [];
      setAddresses(userAddresses);
      const def = userAddresses.find((a) => a.isDefault) || userAddresses[0];
      if (def) {
        setSelectedAddressId(def._id);
        setUseManual(false);
      } else {
        setUseManual(true);
      }
      setManual((m) => ({
        ...m,
        fullName: m.fullName || d.user?.name || '',
        phone: m.phone || d.user?.phone || '',
      }));
    });
  }, [user, items.length, navigate]);

  useEffect(() => {
    if (!coupon?.code || subtotal <= 0) return undefined;
    let cancelled = false;
    api('/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code: coupon.code, subtotal }),
    })
      .then((data) => {
        if (cancelled) return;
        setCoupon({
          code: data.coupon.code,
          type: data.coupon.type,
          value: data.coupon.value,
          discount: data.discount,
          description: data.coupon.description || '',
        });
      })
      .catch(() => {
        if (!cancelled) clearCoupon();
      });
    return () => { cancelled = true; };
  }, [subtotal, coupon?.code]);

  const getShippingAddress = () => {
    if (useManual) return manual;
    const addr = addresses.find((a) => a._id === selectedAddressId);
    if (!addr) return null;
    return {
      fullName: addr.fullName,
      phone: addr.phone,
      line1: addr.line1,
      line2: addr.line2,
      city: addr.city,
      state: addr.state,
      pincode: addr.pincode,
    };
  };

  const payloadBase = () => {
    const shippingAddress = getShippingAddress();
    return {
      items: items.map((i) => ({ productId: i.productId, ...(i.variationId ? { variationId: i.variationId } : {}), quantity: i.quantity })),
      expectedShipping: shipping,
      shippingAddress,
      customerName: user.name,
      customerEmail: user.email,
      customerPhone: shippingAddress?.phone || user.phone,
      ...(coupon?.code ? { couponCode: coupon.code } : {}),
    };
  };

  const payWithRazorpay = async () => {
    const shippingAddress = getShippingAddress();
    if (!shippingAddress?.line1 || !shippingAddress.pincode) {
      setError('Please select or enter a complete delivery address');
      return;
    }
    setPlacing(true);
    setError('');
    try {
      if (useManual && saveToAccount) {
        try {
          await api('/users/addresses', {
            method: 'POST',
            body: JSON.stringify({ ...manual, label: 'Home', isDefault: addresses.length === 0 }),
          });
        } catch {
          // Non-blocking
        }
      }

      const loaded = await loadRazorpayScript();
      if (!loaded) throw new Error('Could not load Razorpay');

      const prep = await api('/payments/razorpay/prepare', {
        method: 'POST',
        body: JSON.stringify(payloadBase()),
      });

      openRazorpayCheckout({
        keyId: prep.keyId,
        amount: prep.amount,
        currency: prep.currency,
        orderId: prep.razorpayOrderId,
        name: user.name,
        email: user.email,
        phone: shippingAddress.phone || user.phone,
        onDismiss: () => {
          setError('Payment cancelled. Your cart is saved.');
          setPlacing(false);
        },
        onFailure: (message) => {
          setError(message);
          setPlacing(false);
        },
        onSuccess: async (response) => {
          try {
            const { order } = await api('/payments/razorpay/verify', {
              method: 'POST',
              body: JSON.stringify({
                intentId: prep.intentId,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              }),
            });
            paymentCompleted.current = true;
            clearCart();
            navigate('/order-success', { state: { orderNumber: order.orderNumber, total: order.total } });
          } catch (err) {
            setError(err.message);
          } finally {
            setPlacing(false);
          }
        },
      });
    } catch (err) {
      setError(err.message);
      setPlacing(false);
    }
  };

  const placeOrder = () => {
    if (!shippingReady) return;
    if (!razorpayEnabled) {
      setError('Online payment is not configured, so checkout is temporarily unavailable. Your cart has been kept.');
      return;
    }
    payWithRazorpay();
  };

  return (
    <>
      <PageHero title="Checkout" subtitle="Review address and payment" breadcrumb={[{ label: 'Home', to: '/' }, { label: 'Cart', to: '/cart' }, { label: 'Checkout' }]} />
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-10 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <section className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FDF2F4] text-[#7A1C24]">
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z" />
                  </svg>
                </div>
                <div>
                  <h2 className="font-serif text-lg font-semibold text-neutral-900">Delivery Address</h2>
                  <p className="text-xs text-neutral-500">Select where you want your order delivered</p>
                </div>
              </div>
              {addresses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUseManual(!useManual)}
                  className="text-xs font-semibold text-[#7A1C24] hover:underline"
                >
                  {useManual ? '← Choose Saved Address' : '+ Add New Address'}
                </button>
              )}
            </div>

            {/* If user has saved addresses and is NOT in manual input mode */}
            {addresses.length > 0 && !useManual ? (
              <div className="mt-5 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  {addresses.map((addr) => {
                    const isSelected = selectedAddressId === addr._id;
                    return (
                      <label
                        key={addr._id}
                        className={`relative flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition ${
                          isSelected
                            ? 'border-[#7A1C24] bg-[#FDFBF9] shadow-xs ring-1 ring-[#7A1C24]'
                            : 'border-neutral-200 bg-white hover:border-neutral-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <input
                                type="radio"
                                name="address"
                                className="accent-[#7A1C24]"
                                checked={isSelected}
                                onChange={() => setSelectedAddressId(addr._id)}
                              />
                              <span className="text-xs font-bold text-neutral-900">{addr.label || 'Home'}</span>
                            </div>
                            {addr.isDefault && (
                              <span className="rounded bg-[#FCECEF] px-2 py-0.5 text-[10px] font-semibold text-[#7A1C24]">
                                Default
                              </span>
                            )}
                          </div>
                          <div className="mt-2.5 text-xs text-neutral-700">
                            <p className="font-semibold text-neutral-900">{addr.fullName}</p>
                            <p className="mt-0.5">{addr.line1}</p>
                            {addr.line2 && <p>{addr.line2}</p>}
                            <p className="text-neutral-600">{addr.city}, {addr.state} {addr.pincode}</p>
                            <p className="mt-1 text-neutral-500">{addr.phone}</p>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setUseManual(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#7A1C24] hover:underline"
                  >
                    <span>+ Deliver to a new address</span>
                  </button>
                  <Link
                    to="/account/addresses"
                    className="text-xs text-neutral-500 hover:text-neutral-800 hover:underline"
                  >
                    Manage addresses in account →
                  </Link>
                </div>
              </div>
            ) : (
              /* Address Form */
              <div className="mt-5">
                {addresses.length > 0 && (
                  <div className="mb-4 flex items-center justify-between rounded-lg bg-[#FAF6F0] p-3 text-xs text-neutral-700">
                    <span>Entering a new delivery address</span>
                    <button
                      type="button"
                      onClick={() => setUseManual(false)}
                      className="font-semibold text-[#7A1C24] hover:underline"
                    >
                      ← Back to saved addresses
                    </button>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">Full Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Denish Ahalpara"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.fullName}
                      onChange={(e) => setManual({ ...manual, fullName: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">Mobile Number *</label>
                    <input
                      type="tel"
                      required
                      placeholder="10-digit mobile number"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.phone}
                      onChange={(e) => setManual({ ...manual, phone: e.target.value })}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-neutral-700">Flat, House no., Building, Street *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 102, Shivalik Residency, Ring Road"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.line1}
                      onChange={(e) => setManual({ ...manual, line1: e.target.value })}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-neutral-700">Area, Colony, Landmark (Optional)</label>
                    <input
                      type="text"
                      placeholder="e.g. Near City Center Mall"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.line2}
                      onChange={(e) => setManual({ ...manual, line2: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">City / Town *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Surat"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.city}
                      onChange={(e) => setManual({ ...manual, city: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">State *</label>
                    <select
                      value={manual.state}
                      onChange={(e) => setManual({ ...manual, state: e.target.value })}
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none bg-white"
                    >
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700">Pincode *</label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      placeholder="6-digit pincode"
                      className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                      value={manual.pincode}
                      onChange={(e) => setManual({ ...manual, pincode: e.target.value.replace(/\D/g, '') })}
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3">
                  <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveToAccount}
                      onChange={(e) => setSaveToAccount(e.target.checked)}
                      className="accent-[#7A1C24] rounded"
                    />
                    <span>Save this address to my account for future orders</span>
                  </label>

                  <Link to="/account/addresses" className="text-xs text-neutral-500 hover:text-neutral-800 hover:underline">
                    Manage all addresses →
                  </Link>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
            <h2 className="font-serif text-lg font-semibold text-neutral-900">Payment Method</h2>
            <p className="text-xs text-neutral-500">Online payment is required. Orders are created only after payment confirmation.</p>
            <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-neutral-900">Pay Online</span>
                {razorpayEnabled ? (
                  <span className="rounded bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">UPI, Cards, Netbanking</span>
                ) : (
                  <span className="rounded bg-neutral-200 px-2 py-0.5 text-[10px] font-medium text-neutral-600">Temporarily unavailable</span>
                )}
              </div>
              <p className="mt-1 text-xs text-neutral-500">{razorpayEnabled ? 'Pay securely online to place your order.' : 'Online payments are not configured. Your cart will stay saved until checkout is available.'}</p>
            </div>
          </section>
        </div>

        <aside className="h-fit rounded-xl border border-neutral-200 bg-white p-6 shadow-card">
          <h2 className="font-serif text-xl text-maroon">Order Summary</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {items.map((i) => (
              <li key={getCartItemKey(i)} className="flex justify-between gap-2">
                <span className="truncate">{i.title}{i.variationLabel ? ` · ${i.variationLabel}` : ''} × {i.quantity}</span>
                <span>{formatPrice(i.price * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <CouponApply
              subtotal={subtotal}
              coupon={coupon}
              onApplied={setCoupon}
              onCleared={clearCoupon}
            />
          </div>
          <dl className="mt-4 space-y-2 border-t pt-4 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatPrice(subtotal)}</dd></div>
            <div className="flex justify-between"><dt>Shipping</dt><dd>{shippingReady ? (shipping === 0 ? 'FREE' : formatPrice(shipping)) : shippingMessage}</dd></div>
            {discount > 0 && (
              <div className="flex justify-between text-emerald-800">
                <dt>Coupon ({coupon.code})</dt>
                <dd>−{formatPrice(discount)}</dd>
              </div>
            )}
            <div className="flex justify-between font-semibold text-maroon"><dt>Total</dt><dd>{shippingReady ? formatPrice(total) : '—'}</dd></div>
          </dl>
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          <button
            type="button"
            className="btn-primary mt-6 w-full"
            disabled={placing || !razorpayEnabled || !shippingReady}
            onClick={placeOrder}
          >
            {placing ? 'Processing payment…' : razorpayEnabled ? 'Pay online' : 'Online payment unavailable'}
          </button>
        </aside>
      </div>
    </>
  );
}
