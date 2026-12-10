import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const CartContext = createContext(null);
const STORAGE_KEY = 'arc_cart';
const COUPON_KEY = 'arc_cart_coupon';
const INIT_KEY = 'arc_cart_seeded_v1';

export function getCartItemKey(item) {
  if (item?.cartKey) return item.cartKey;
  return `${item?.productId || item?.slug || 'item'}::${item?.variationId || 'base'}`;
}

function loadCoupon() {
  try {
    const raw = localStorage.getItem(COUPON_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const DEFAULT_CART_ITEMS = [
  {
    productId: 'cart-default-1',
    slug: 'pearl-beaded-fringe-trim',
    title: 'Pearl Beaded Gold Lace',
    size: '2.5 cm',
    price: 320,
    unit: 'Meter',
    rating: 4.8,
    reviewCount: 96,
    image: '/images/provided-pearl-lace.jpg',
    quantity: 2,
  },
  {
    productId: 'cart-default-2',
    slug: 'golden-zari-embroidered-border',
    title: 'Floral Zari Border Trim',
    size: '4 cm',
    price: 350,
    unit: 'Meter',
    rating: 4.7,
    reviewCount: 82,
    image: '/images/provided-floral-lace.jpg',
    quantity: 1,
  },
  {
    productId: 'cart-default-3',
    slug: 'multicolour-pom-pom-trim',
    title: 'Pom Pom Trim',
    size: '3 cm',
    price: 290,
    unit: 'Meter',
    rating: 4.7,
    reviewCount: 52,
    image: '/images/product-4.jpg',
    quantity: 3,
  },
  {
    productId: 'cart-default-4',
    slug: 'kundan-hanging-latkan',
    title: 'Designer Gold Latkan Trim',
    size: '5 cm',
    price: 420,
    unit: 'Meter',
    rating: 4.9,
    reviewCount: 110,
    image: '/images/product-5.jpg',
    quantity: 1,
  },
];

function loadCart() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Clean out mock demo items so new & returning visitors start clean
    return parsed.filter((item) => !String(item.productId || '').startsWith('cart-default-'));
  } catch {
    return [];
  }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(loadCart);
  const [coupon, setCouponState] = useState(loadCoupon);
  const [isCartOpen, setIsCartOpen] = useState(false);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  useEffect(() => {
    if (coupon) localStorage.setItem(COUPON_KEY, JSON.stringify(coupon));
    else localStorage.removeItem(COUPON_KEY);
  }, [coupon]);

  const setCoupon = (next) => setCouponState(next);
  const clearCoupon = () => setCouponState(null);
  const openCart = () => setIsCartOpen(true);
  const closeCart = () => setIsCartOpen(false);

  const addItem = (product, quantity = 1, options = {}) => {
    const activeVariations = (product?.variations || []).filter((variation) => variation.isActive !== false);
    if (activeVariations.length && !options?.variation?._id) return false;
    setItems((prev) => {
      const id = product._id || product.productId || product.slug;
      const variation = options?.variation || null;
      const variationId = variation?._id ? String(variation._id) : null;
      const cartKey = `${id}::${variationId || 'base'}`;
      const idx = prev.findIndex((i) => getCartItemKey(i) === cartKey);
      const image = variation?.image ||
        product.image ||
        product.images?.find((img) => img.isMain)?.url ||
        product.images?.[0]?.url ||
        '/images/product-1.jpg';

      const stockSource = variation ? variation.stock : product.stock;
      const trackStock = product.trackStock !== false && stockSource != null && Number.isFinite(Number(stockSource));
      const maxQuantity = trackStock ? Math.max(0, Number(stockSource)) : Infinity;

      if (idx >= 0) {
        const next = [...prev];
        const updatedQty = Math.min(next[idx].quantity + quantity, maxQuantity);
        if (updatedQty < 1) return prev;
        next[idx] = {
          ...next[idx],
          rating: product.rating ?? 0,
          reviewCount: product.reviewCount ?? 0,
          quantity: updatedQty,
          ...(trackStock ? { maxStock: maxQuantity, ...(variationId ? { variantStock: maxQuantity } : {}) } : {}),
        };
        return next;
      }

      const safeQuantity = Math.min(quantity, maxQuantity);
      if (safeQuantity < 1) return prev;

      return [
        ...prev,
        {
          productId: id,
          cartKey,
          ...(trackStock ? { maxStock: maxQuantity } : {}),
          ...(variationId ? {
            variationId,
            variationLabel: options.variationLabel || [variation.name, variation.attributes?.color, variation.attributes?.width].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '),
            variationName: variation.name || '',
            variationColor: variation.attributes?.color || '',
            variationWidth: variation.attributes?.width || '',
            variantStock: trackStock ? maxQuantity : null,
          } : {}),
          slug: product.slug,
          title: product.title,
          size: product.size || '3 cm',
          price: variation ? variation.price : product.price,
          unit: product.unit || 'Meter',
          rating: product.rating ?? 0,
          reviewCount: product.reviewCount ?? 0,
          image,
          quantity: safeQuantity,
        },
      ];
    });

    if (options?.openDrawer !== false) {
      setIsCartOpen(true);
    }
  };

  const updateQuantity = (productId, quantity) => {
    if (quantity < 1) {
      removeItem(productId);
      return;
    }
    setItems((prev) => prev.map((i) => {
      if (getCartItemKey(i) !== productId && (i.variationId || i.productId !== productId)) return i;
      const cap = i.maxStock ?? (i.variationId ? i.variantStock : null);
      const safeQty = cap != null && Number.isFinite(Number(cap)) ? Math.min(quantity, Math.max(1, Number(cap))) : quantity;
      return { ...i, quantity: safeQty };
    }));
  };

  const removeItem = (productId) => {
    setItems((prev) => prev.filter((i) => getCartItemKey(i) !== productId && (i.variationId || i.productId !== productId)));
  };

  const clearCart = () => {
    setItems([]);
    setCouponState(null);
  };

  const count = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);

  const value = useMemo(
    () => ({
      items,
      count,
      subtotal,
      coupon,
      setCoupon,
      clearCoupon,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
      setItems,
      isCartOpen,
      openCart,
      closeCart,
      setIsCartOpen,
    }),
    [items, count, subtotal, coupon, isCartOpen]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
