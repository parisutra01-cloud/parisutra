import { useShippingSettings } from '../../context/StoreSettingsContext.jsx';
import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getCartItemKey, useCart } from '../../context/CartContext.jsx';
import { formatPrice, unitLabel } from '../../utils/format.js';

export default function CartDrawer() {
  const { shippingForSubtotal, shippingReady, shippingMessage } = useShippingSettings();
  const { items, count, subtotal, isCartOpen, closeCart, updateQuantity, removeItem, coupon } = useCart();
  const navigate = useNavigate();
  const drawerRef = useRef(null);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isCartOpen) {
        closeCart();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCartOpen, closeCart]);

  // Lock body scroll when drawer is open
  useEffect(() => {
    if (isCartOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isCartOpen]);

  if (!isCartOpen) return null;

  const discountAmount = coupon?.discount ? Math.min(coupon.discount, subtotal) : 0;
  const estimatedShipping = shippingForSubtotal(subtotal);
  const estimatedTotal = Math.max(0, subtotal - discountAmount + estimatedShipping);

  const handleCheckout = () => {
    if (!shippingReady) return;
    closeCart();
    navigate('/checkout');
  };

  const handleViewCart = () => {
    closeCart();
    navigate('/cart');
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden" role="dialog" aria-modal="true" aria-label="Shopping Cart Drawer">
      {/* Dimmed Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity duration-300"
        onClick={closeCart}
      />

      {/* Slide-out Panel */}
      <div className="fixed inset-y-0 right-0 flex max-w-full pl-10">
        <div
          ref={drawerRef}
          className="relative flex w-screen max-w-md flex-col bg-white shadow-2xl transition-transform duration-300 ease-in-out"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-neutral-200/80 px-6 py-4">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FAF0EE] text-maroon">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M6.5 8h11l-.8 11.5h-9.4z" />
                  <path d="M9 8V6.8A3 3 0 0 1 12 3.8 3 3 0 0 1 15 6.8V8" />
                </svg>
              </span>
              <h2 className="font-serif text-lg font-bold text-neutral-900">
                Shopping Cart ({count})
              </h2>
            </div>
            <button
              type="button"
              onClick={closeCart}
              aria-label="Close cart drawer"
              className="rounded-full p-2 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 transition"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Item List / Empty State */}
          <div className="flex-1 overflow-y-auto px-6 py-4">
            {items.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center py-12">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FAF0EE] text-maroon">
                  <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                  </svg>
                </div>
                <h3 className="mt-4 font-serif text-lg font-medium text-neutral-800">Your cart is empty</h3>
                <p className="mt-1 max-w-xs text-xs text-neutral-500">
                  Explore our premium handcrafted laces, borders, latkans, and trims.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    closeCart();
                    navigate('/new-arrivals');
                  }}
                  className="mt-6 rounded-full bg-maroon px-6 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#8E1029] transition"
                >
                  Explore Collection →
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {items.map((item) => (
                  <li key={getCartItemKey(item)} className="flex gap-4 py-4">
                    {/* Thumbnail */}
                    <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-neutral-200/80 bg-neutral-50">
                      <img
                        src={item.image}
                        alt={item.title}
                        className="h-full w-full object-cover object-center"
                        onError={(e) => {
                          e.target.src = '/images/product-1.jpg';
                        }}
                      />
                    </div>

                    {/* Details */}
                    <div className="flex flex-1 flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <Link
                            to={`/product/${item.slug}`}
                            onClick={closeCart}
                            className="font-serif text-sm font-medium text-neutral-900 hover:text-maroon line-clamp-1 transition"
                          >
                            {item.title}
                          </Link>
                          <button
                            type="button"
                            onClick={() => removeItem(getCartItemKey(item))}
                            className="text-neutral-400 hover:text-red-600 transition"
                            title="Remove item"
                          >
                            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                        <p className="text-[11px] text-neutral-500">
                          Unit: {unitLabel(item.unit)} · {formatPrice(item.price)}
                        </p>
                        {item.variationLabel && <p className="text-[11px] text-neutral-600">Option: {item.variationLabel}</p>}
                      </div>

                      <div className="flex items-center justify-between pt-2">
                        {/* Quantity Stepper */}
                        <div className="flex items-center rounded-lg border border-neutral-200 bg-neutral-50">
                          <button
                            type="button"
                            onClick={() => updateQuantity(getCartItemKey(item), item.quantity - 1)}
                            disabled={item.quantity <= 1}
                            className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-600 hover:bg-neutral-200/60 disabled:opacity-30 rounded-l-lg transition"
                          >
                            –
                          </button>
                          <span className="flex h-7 w-8 items-center justify-center text-xs font-semibold text-neutral-800">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(getCartItemKey(item), item.quantity + 1)}
                            disabled={(() => {
                              const cap = item.maxStock ?? (item.variationId ? item.variantStock : null);
                              return cap != null && Number.isFinite(Number(cap)) && item.quantity >= Number(cap);
                            })()}
                            className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-600 hover:bg-neutral-200/60 rounded-r-lg transition disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>

                        {/* Line Total */}
                        <span className="font-medium text-xs text-maroon">
                          {formatPrice(item.price * item.quantity)}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Footer Checkout Summary */}
          {items.length > 0 && (
            <div className="border-t border-neutral-200 bg-neutral-50/70 p-6 space-y-3">
              <div className="space-y-1.5 text-xs text-neutral-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-semibold text-neutral-900">{formatPrice(subtotal)}</span>
                </div>

                {discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>Coupon Discount ({coupon.code})</span>
                    <span>-{formatPrice(discountAmount)}</span>
                  </div>
                )}

                <div className="flex justify-between">
                  <span>Estimated Shipping</span>
                  <span className={estimatedShipping === 0 ? 'font-semibold text-emerald-700' : 'text-neutral-900'}>
                    {shippingReady ? (estimatedShipping === 0 ? 'FREE' : formatPrice(estimatedShipping)) : shippingMessage}
                  </span>
                </div>

                <div className="flex justify-between border-t border-neutral-200/80 pt-2 text-sm font-bold text-neutral-900">
                  <span>Estimated Total</span>
                  <span className="text-maroon">{shippingReady ? formatPrice(estimatedTotal) : '—'}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleCheckout}
                  disabled={!shippingReady}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-maroon py-3 text-xs font-bold uppercase tracking-wider text-white shadow-sm hover:bg-[#8E1029] transition"
                >
                  Proceed to Checkout →
                </button>
                <button
                  type="button"
                  onClick={handleViewCart}
                  className="flex w-full items-center justify-center rounded-xl border border-neutral-300 bg-white py-2.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 hover:text-maroon transition"
                >
                  View Full Cart & Apply Coupons
                </button>
              </div>

              <p className="text-center text-[10px] text-neutral-400">
                Taxes and final shipping calculated at checkout.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
