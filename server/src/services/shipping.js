import { StoreSettings } from '../models/StoreSettings.js';

export async function shippingForSubtotal(subtotal) {
  const settings = await StoreSettings.findById('storefront').select('shippingFee freeShippingThreshold')
    || new StoreSettings();
  return subtotal === 0 || subtotal >= settings.freeShippingThreshold ? 0 : settings.shippingFee;
}
