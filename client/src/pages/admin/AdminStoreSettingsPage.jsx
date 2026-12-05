import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

const EMPTY_SETTINGS = {
  shippingFee: 99,
  freeShippingThreshold: 999,
  supportEmail: '',
  supportPhone: '',
  businessAddress: '',
  instagramUrl: '',
  facebookUrl: '',
  youtubeUrl: '',
};

const FIELDS = [
  { name: 'shippingFee', label: 'Shipping fee (₹)', type: 'number' },
  { name: 'freeShippingThreshold', label: 'Free shipping from (₹)', type: 'number' },
  { name: 'supportEmail', label: 'Support email', type: 'email', placeholder: 'support@example.com' },
  { name: 'supportPhone', label: 'Support phone', type: 'tel', placeholder: '+91 98765 43210' },
  { name: 'businessAddress', label: 'Business address', type: 'textarea', placeholder: 'Street, city, state and postal code' },
  { name: 'instagramUrl', label: 'Instagram URL', type: 'url', placeholder: 'https://instagram.com/your-store' },
  { name: 'facebookUrl', label: 'Facebook URL', type: 'url', placeholder: 'https://facebook.com/your-store' },
  { name: 'youtubeUrl', label: 'YouTube URL', type: 'url', placeholder: 'https://youtube.com/@your-store' },
];

export default function AdminStoreSettingsPage() {
  const [settings, setSettings] = useState(EMPTY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    api('/cms/settings', { cache: 'no-store' })
      .then(({ settings: next }) => {
        if (active) setSettings({ ...EMPTY_SETTINGS, ...next });
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load store settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  function updateField(event) {
    setSettings((current) => ({ ...current, [event.target.name]: event.target.value }));
    setSaved(false);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const { settings: next } = await api('/cms/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...settings, shippingFee: Number(settings.shippingFee), freeShippingThreshold: Number(settings.freeShippingThreshold) }),
      });
      setSettings({ ...EMPTY_SETTINGS, ...next });
      setSaved(true);
    } catch (err) {
      setError(err.message || 'Could not save store settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl">
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#B01634]">Store configuration</p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#800020]">Store settings</h1>
        <p className="mt-2 text-sm text-[#64748B]">Shipping uses the subtotal before discounts. Set the fee to ₹0 for free shipping on every order.</p>
      </div>

      {error && <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {saved && <div role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Store settings saved.</div>}

      <form onSubmit={handleSubmit} className="rounded-2xl border border-[#EFE3E4] bg-white p-5 shadow-sm sm:p-7">
        {loading ? (
          <p role="status" className="py-8 text-center text-sm text-[#64748B]">Loading store settings…</p>
        ) : (
          <>
            <div className="grid gap-5 sm:grid-cols-2">
              {FIELDS.map((field) => (
                <label key={field.name} className={`block ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
                  <span className="mb-1.5 block text-xs font-semibold text-[#334155]">{field.label}</span>
                  {field.type === 'textarea' ? (
                    <textarea
                      name={field.name}
                      value={settings[field.name]}
                      onChange={updateField}
                      placeholder={field.placeholder}
                      maxLength={500}
                      rows={3}
                      className="w-full rounded-xl border border-[#E5D9DB] bg-white px-3.5 py-3 text-sm text-[#1E293B] outline-none transition focus:border-[#B01634] focus:ring-2 focus:ring-[#B01634]/10"
                    />
                  ) : (
                    <input
                      name={field.name}
                      type={field.type}
                      {...(field.type === 'number' ? { required: true, min: 0, max: 100000000, step: 1 } : {})}
                      value={settings[field.name]}
                      onChange={updateField}
                      placeholder={field.placeholder}
                      maxLength={field.name === 'supportEmail' ? 254 : field.type === 'tel' ? 32 : 500}
                      className="w-full rounded-xl border border-[#E5D9DB] bg-white px-3.5 py-3 text-sm text-[#1E293B] outline-none transition focus:border-[#B01634] focus:ring-2 focus:ring-[#B01634]/10"
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="mt-7 flex justify-end border-t border-[#F1E8E9] pt-5">
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#8E1428] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#6E1021] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save settings'}
              </button>
            </div>
          </>
        )}
      </form>
    </section>
  );
}
