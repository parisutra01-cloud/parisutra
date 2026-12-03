import { Link } from 'react-router-dom';

/** Products with choices must be opened so the shopper can select a real purchasable variant. */
export default function ProductCartAction({ product, addItem, className = '', children = 'Add to Cart', ...props }) {
  const hasChoices = (product?.variations || []).some((variation) => variation.isActive !== false);
  if (hasChoices) {
    return <Link to={`/product/${product.slug}`} className={className} {...props}>Choose options</Link>;
  }
  return <button type="button" className={className} onClick={() => addItem(product, 1)} {...props}>{children}</button>;
}
