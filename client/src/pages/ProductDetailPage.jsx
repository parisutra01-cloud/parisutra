import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import WholesaleEnquiryForm from '../components/WholesaleEnquiryForm.jsx';
import { api } from '../api/client.js';
import { useCart } from '../context/CartContext.jsx';
import { useWishlist } from '../context/WishlistContext.jsx';
import { addRecentlyViewed } from '../hooks/useRecentlyViewed.js';
import { formatPrice, unitLabel } from '../utils/format.js';
import StarRating from '../components/StarRating.jsx';
import ProductReviewsSection from '../components/reviews/ProductReviewsSection.jsx';

export default function ProductDetailPage() {
  const { slug } = useParams();
  const [product, setProduct] = useState(null);
  const [qty, setQty] = useState(1);
  const [selectedColor, setSelectedColor] = useState('all');
  const [selectedVariationId, setSelectedVariationId] = useState('');
  const [selectedImageUrl, setSelectedImageUrl] = useState('');
  const [error, setError] = useState('');
  const [showWholesale, setShowWholesale] = useState(false);
  const { addItem } = useCart();
  const { isWishlisted, toggleWishlist } = useWishlist();

  useEffect(() => {
    setError('');
    setProduct(null);
    api(`/products/slug/${slug}`)
      .then((d) => {
        setProduct(d.product);
        addRecentlyViewed(d.product);
      })
      .catch((err) => {
        setError(err.status === 404 ? 'Product not found' : 'Product could not be loaded. Please try again.');
      });
  }, [slug]);

  useEffect(() => {
    setSelectedColor('all');
    setSelectedImageUrl('');
    setQty(1);
    const available = (product?.variations || []).filter((variation) => variation.isActive !== false);
    setSelectedVariationId(available.length === 1 ? String(available[0]._id) : '');
  }, [product?.slug]);

  if (error) {
    return <p className="py-20 text-center">{error}</p>;
  }
  if (!product) {
    return <p className="py-20 text-center text-neutral-500">Loading…</p>;
  }

  const activeVariations = (product.variations || []).filter((variation) => variation.isActive !== false);
  const selectedVariation = activeVariations.find((variation) => String(variation._id) === selectedVariationId) || null;
  const trackStock = product.trackStock !== false;
  const availableStock = selectedVariation ? Number(selectedVariation.stock ?? 0) : Number(product.stock ?? 0);
  const isOutOfStock = trackStock && availableStock < 1;
  const maxSelectableQty = trackStock ? Math.max(1, availableStock) : Infinity;
  const unitText = unitLabel(product.unit || 'meter');
  const variantImages = activeVariations.filter((variation) => variation.image).map((variation) => ({
    url: variation.image,
    isMain: selectedVariation && String(variation._id) === selectedVariationId,
    color: variation.attributes?.color || '',
  }));
  const allImages = [...(product.images?.length ? product.images : [{ url: '/images/product-1.jpg', isMain: true }])];
  for (const image of variantImages) if (!allImages.some((existing) => existing.url === image.url)) allImages.push(image);
  const matchingColorImages = selectedColor === 'all' ? [] : allImages.filter((image) => image.color === selectedColor);
  const sharedImages = selectedColor === 'all' ? [] : allImages.filter((image) => !image.color);
  const images = selectedColor === 'all' ? allImages : matchingColorImages.length ? matchingColorImages : sharedImages;
  const main = images.find((image) => image.url === selectedImageUrl)
    || (selectedColor !== 'all' && images.find((image) => image.color === selectedColor && image.isMain))
    || (selectedColor !== 'all' && images.find((image) => image.color === selectedColor))
    || images.find((image) => image.isMain)
    || images[0];

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <p className="text-xs text-neutral-500">
        <Link to="/">Home</Link> /{' '}
        <Link to={`/category/${product.category?.slug}`}>{product.category?.name}</Link> / {product.title}
      </p>

      <div className="mt-6 grid gap-10 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="aspect-square overflow-hidden rounded-2xl bg-blush">
            {main ? <img data-testid="product-main-image" src={main.url} alt={product.title} className="h-full w-full object-cover" /> : <p className="flex h-full items-center justify-center px-6 text-center text-sm text-neutral-500">No images assigned to {selectedColor} yet.</p>}
          </div>
          <div className="flex flex-wrap gap-3">
            {images.map((img, idx) => (
              <button key={img.url || idx} type="button" onClick={() => setSelectedImageUrl(img.url)} aria-label={`Show product image ${idx + 1}`} className={`h-20 w-20 overflow-hidden rounded-lg border ${main.url === img.url ? 'border-maroon ring-2 ring-maroon/20' : 'border-neutral-200'}`}>
                <img src={img.url} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>

        <div>
          <h1 className="font-serif text-3xl text-maroon">{product.title}</h1>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-semibold text-maroon">{selectedVariation ? formatPrice(selectedVariation.price) : activeVariations.length ? `From ${formatPrice(Math.min(...activeVariations.map((variation) => variation.price)))}` : formatPrice(product.price)}</span>
            <span className="text-sm text-neutral-500">/ {unitLabel(product.unit)}</span>
            {(selectedVariation?.comparePrice || product.comparePrice) && (
              <span className="text-sm text-neutral-400 line-through">{formatPrice(selectedVariation?.comparePrice || product.comparePrice)}</span>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <StarRating value={product.rating ?? 0} />
            <span className="text-xs text-neutral-500">· {product.reviewCount ?? 0} reviews</span>
          </div>
          <p className="mt-6 text-sm leading-relaxed text-neutral-700">{product.shortDescription}</p>

          {activeVariations.length > 0 && (
            <label className="mt-6 block max-w-md text-sm font-semibold text-neutral-700">
              Choose an option <span className="text-red-600">*</span>
              <select
                value={selectedVariationId}
                onChange={(event) => {
                  const variation = activeVariations.find((entry) => String(entry._id) === event.target.value);
                  setSelectedVariationId(event.target.value);
                  setSelectedColor(variation?.attributes?.color || 'all');
                  setSelectedImageUrl(variation?.image || '');
                  setQty(1);
                }}
                className="mt-2 w-full rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm font-normal"
                aria-label="Choose product color or size"
              >
                <option value="">Select color / size</option>
                {activeVariations.map((variation) => {
                  const attributes = [variation.attributes?.color, variation.attributes?.width].filter(Boolean);
                  const label = [...new Set([variation.name, ...attributes].filter(Boolean))].join(' · ');
                  const soldOut = product.trackStock !== false && Number(variation.stock || 0) < 1;
                  return <option key={variation._id} value={variation._id} disabled={soldOut}>{label} — {formatPrice(variation.price)}{soldOut ? ' · Sold out' : ''}</option>;
                })}
              </select>
              {selectedVariation && <span className="mt-1 block text-xs font-normal text-neutral-500">{product.trackStock === false ? 'Available' : `${selectedVariation.stock} ${unitText} available`}</span>}
            </label>
          )}

          {!activeVariations.length && product.colors?.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold text-neutral-700">Preview images for: {selectedColor === 'all' ? 'All colors' : selectedColor}</h3>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Filter product images by color">
                <button type="button" onClick={() => { setSelectedColor('all'); setSelectedImageUrl(''); }} aria-pressed={selectedColor === 'all'} className={`rounded-full border px-3 py-1.5 text-xs ${selectedColor === 'all' ? 'border-maroon bg-blush text-maroon' : 'border-neutral-300'}`}>All images</button>
                {product.colors.map((color) => (
                  <button key={color} type="button" data-testid={`product-color-option-${color}`} onClick={() => { setSelectedColor(color); setSelectedImageUrl(''); }} aria-pressed={selectedColor === color} className={`rounded-full border px-3 py-1.5 text-xs ${selectedColor === color ? 'border-maroon bg-blush text-maroon' : 'border-neutral-300'}`}>{color}</button>
                ))}
              </div>
            </div>
          )}

          {trackStock && (activeVariations.length === 0 || selectedVariation) && (
            isOutOfStock ? (
              <p className="mt-4 text-sm font-medium text-red-600">Out of stock</p>
            ) : availableStock <= (product.lowStockAlert ?? 10) ? (
              <p className="mt-4 text-sm text-amber-700">Only {availableStock} {unitText} left in stock</p>
            ) : null
          )}

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <div className="flex items-center rounded-full border border-neutral-200">
              <button
                type="button"
                className="px-4 py-2 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={isOutOfStock || qty <= 1}
                onClick={() => setQty(Math.max(1, qty - 1))}
              >−</button>
              <span className="min-w-8 text-center">{isOutOfStock ? 0 : Math.min(qty, maxSelectableQty)}</span>
              <button
                type="button"
                className="px-4 py-2 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={isOutOfStock || (trackStock && qty >= availableStock)}
                onClick={() => setQty((prev) => Math.min(maxSelectableQty, prev + 1))}
              >+</button>
            </div>
            <button
              type="button"
              className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              disabled={(activeVariations.length > 0 && !selectedVariation) || isOutOfStock || (trackStock && qty > availableStock)}
              onClick={() => addItem(product, Math.min(qty, maxSelectableQty), selectedVariation ? { variation: selectedVariation } : {})}
            >
              {isOutOfStock ? 'Out of Stock' : 'Add to Cart'}
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => toggleWishlist(product)}
            >
              {isWishlisted(product) ? 'In Wishlist' : 'Add to Wishlist'}
            </button>
          </div>

          {product.material?.length > 0 && (
            <div className="mt-8">
              <h3 className="text-sm font-semibold uppercase text-neutral-500">Material</h3>
              <p className="mt-1 text-sm">{product.material.join(', ')}</p>
            </div>
          )}

          <div className="mt-10 rounded-xl border border-gold/30 bg-blush/50 p-4">
            <p className="text-sm font-medium text-maroon">Buying in bulk?</p>
            <p className="text-xs text-neutral-600">Get wholesale pricing for boutiques and designers.</p>
            <button type="button" className="btn-outline mt-3 text-xs" onClick={() => setShowWholesale(!showWholesale)}>
              Enquire for wholesale
            </button>
            {showWholesale && (
              <div className="mt-4">
                <WholesaleEnquiryForm productTitle={product.title} productId={product._id} />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Customer Reviews & Ratings Section */}
      <ProductReviewsSection
        productId={product._id}
        productSlug={product.slug || slug}
        productTitle={product.title}
      />
    </div>
  );
}
