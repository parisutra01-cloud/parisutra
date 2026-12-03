import { useDesignImages } from '../context/StoreSettingsContext.jsx';

/** Storefront image that honors an admin's replacement for a shipped design image. */
export default function DesignImage({ src, ...props }) {
  const designImages = useDesignImages();
  return <img src={designImages[src] || src} {...props} />;
}
