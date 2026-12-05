import { Link } from 'react-router-dom';

/** Products with choices must be opened so the shopper can select a real purchasable variant. */
export default function ProductCartAction({ product, addItem, className = '', children = 'Add to Cart', ...props }) {
  const activeVariations = (product?.variations || []).filter((variation) => variation.isActive !== false);
  if (activeVariations.length > 0) {
    return <Link to={`/product/${product.slug}`} className={className} {...props}>Choose options</Link>;
  }
  const outOfStock = product?.trackStock !== false && product?.stock != null && Number(product.stock) < 1;
  return (
    <button
      type="button"
      disabled={outOfStock}
      className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
      onClick={() => addItem(product, 1)}
      {...props}
    >
      {outOfStock ? 'Out of Stock' : children}
    </button>
  );
}
