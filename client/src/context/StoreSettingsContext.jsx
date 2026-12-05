import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api/client.js';

const StoreSettingsContext = createContext({ settings: {}, designImages: {} });

export function StoreSettingsProvider({ children }) {
  const [settings, setSettings] = useState({});
  const [designImages, setDesignImages] = useState({});

  useEffect(() => {
    let active = true;
    api('/cms/public/settings', { cache: 'no-store' })
      .then(({ settings: saved }) => { if (active && saved) setSettings(saved); })
      .catch(() => {});
    api('/cms/public/design-images', { cache: 'no-store' })
      .then(({ items = [] }) => {
        if (active) setDesignImages(Object.fromEntries(items.map((item) => [item.sourcePath, item.imageUrl])));
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // Apply admin image overrides to every bundled storefront image, including
  // images rendered from data-driven page sections and shared page heroes.
  useEffect(() => {
    const applyOverride = (image) => {
      const currentSrc = image.getAttribute('src');
      if (!currentSrc) return;
      const sourcePath = image.getAttribute('data-design-image-source');
      const lastApplied = image.getAttribute('data-design-image-applied');
      if (!sourcePath || (lastApplied && currentSrc !== lastApplied)) {
        image.setAttribute('data-design-image-source', currentSrc);
        image.removeAttribute('data-design-image-applied');
      }
      const original = image.getAttribute('data-design-image-source');
      const replacement = designImages[original];
      if (replacement && image.getAttribute('src') !== replacement) {
        image.setAttribute('data-design-image-applied', replacement);
        image.setAttribute('src', replacement);
      } else if (!replacement) {
        image.removeAttribute('data-design-image-applied');
      }
    };

    document.querySelectorAll('img').forEach(applyOverride);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') applyOverride(record.target);
        else record.addedNodes.forEach((node) => {
          if (node instanceof HTMLImageElement) applyOverride(node);
          node.querySelectorAll?.('img').forEach(applyOverride);
        });
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src'],
    });
    return () => observer.disconnect();
  }, [designImages]);

  return <StoreSettingsContext.Provider value={{ settings, designImages }}>{children}</StoreSettingsContext.Provider>;
}

export function useStoreSettings() {
  return useContext(StoreSettingsContext).settings;
}

export function useShippingSettings() {
  const { shippingFee = 99, freeShippingThreshold = 999 } = useStoreSettings();
  const freeShippingMessage = shippingFee === 0 || freeShippingThreshold === 0
    ? 'Free shipping on all orders'
    : `Free shipping on orders of ₹${freeShippingThreshold} or more`;
  return {
    freeShippingMessage,
    shippingForSubtotal: (subtotal) => subtotal === 0 || subtotal >= freeShippingThreshold ? 0 : shippingFee,
  };
}

export function useDesignImages() {
  return useContext(StoreSettingsContext).designImages;
}
