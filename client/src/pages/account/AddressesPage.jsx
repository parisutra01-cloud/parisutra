import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Puducherry', 'Chandigarh'
];

const emptyForm = {
  label: 'Home',
  fullName: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  state: 'Gujarat',
  pincode: '',
  isDefault: false,
};

export default function AddressesPage() {
  const { user } = useAuth();
  const [addresses, setAddresses] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api('/users/profile')
      .then((d) => setAddresses(d.user?.addresses || []))
      .catch(() => setAddresses([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openNewForm = () => {
    setForm({
      ...emptyForm,
      fullName: user?.name || '',
      phone: user?.phone || '',
    });
    setEditingId(null);
    setShowForm(true);
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.phone.trim() || !form.line1.trim() || !form.city.trim() || !form.pincode.trim()) {
      alert('Please fill in all required fields (Name, Phone, Address, City, Pincode).');
      return;
    }
    if (form.pincode.trim().length !== 6) {
      alert('Please enter a valid 6-digit pincode.');
      return;
    }
    try {
      if (editingId) {
        await api(`/users/addresses/${editingId}`, { method: 'PUT', body: JSON.stringify(form) });
      } else {
        await api('/users/addresses', { method: 'POST', body: JSON.stringify(form) });
      }
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
      load();
    } catch (err) {
      alert(err.message || 'Failed to save address. Please try again.');
    }
  };

  const startEdit = (addr) => {
    setForm({
      label: addr.label,
      fullName: addr.fullName,
      phone: addr.phone,
      line1: addr.line1,
      line2: addr.line2 || '',
      city: addr.city,
      state: addr.state,
      pincode: addr.pincode,
      isDefault: addr.isDefault,
    });
    setEditingId(addr._id);
    setShowForm(true);
  };

  const remove = async (id) => {
    if (!confirm('Delete this address?')) return;
    await api(`/users/addresses/${id}`, { method: 'DELETE' });
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-serif text-2xl text-maroon">My Addresses</h2>
          <p className="mt-1 text-xs text-neutral-500">
            Manage your delivery and billing addresses for faster checkout.
          </p>
        </div>
        <button
          type="button"
          className="btn-primary text-xs"
          onClick={openNewForm}
        >
          + Add Address
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-neutral-400">Loading addresses...</div>
      ) : addresses.length === 0 && !showForm ? (
        <div className="mt-8 rounded-2xl border border-dashed border-[#ECE2D8] bg-white p-10 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#FDF2F4] text-[#7A1C24]">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor">
              <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z" />
            </svg>
          </div>
          <h3 className="mt-4 font-serif text-lg font-semibold text-neutral-900">No Saved Addresses</h3>
          <p className="mx-auto mt-1 max-w-sm text-xs text-neutral-500">
            You haven't saved any delivery addresses yet. Add your address now for a seamless checkout.
          </p>
          <button
            type="button"
            onClick={openNewForm}
            className="btn-primary mt-5 text-xs"
          >
            + Add Your First Address
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {addresses.map((addr) => (
            <div
              key={addr._id}
              className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-neutral-900">{addr.label || 'Address'}</span>
                  {addr.isDefault && (
                    <span className="rounded bg-[#FCECEF] px-2 py-0.5 text-xs font-semibold text-[#7A1C24]">
                      Default
                    </span>
                  )}
                </div>
                <p className="mt-2 text-sm font-medium text-neutral-800">{addr.fullName}</p>
                <p className="text-xs text-neutral-600">{addr.line1}</p>
                {addr.line2 && <p className="text-xs text-neutral-600">{addr.line2}</p>}
                <p className="text-xs text-neutral-600">{addr.city}, {addr.state} {addr.pincode}</p>
                <p className="mt-1 text-xs text-neutral-500">{addr.phone}</p>
              </div>
              <div className="mt-4 flex gap-4 border-t border-neutral-100 pt-3 text-xs">
                <button type="button" className="font-medium text-maroon hover:underline" onClick={() => startEdit(addr)}>
                  Edit
                </button>
                <button type="button" className="text-neutral-500 hover:text-red-600 hover:underline" onClick={() => remove(addr._id)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <form onSubmit={save} className="mt-8 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FDF2F4] text-[#7A1C24]">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z" />
                </svg>
              </div>
              <div>
                <h3 className="font-serif text-lg font-semibold text-neutral-900">
                  {editingId ? 'Edit Address' : 'Add New Address'}
                </h3>
                <p className="text-xs text-neutral-500">
                  Enter your complete shipping address details below.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-neutral-400 hover:text-neutral-700"
            >
              ✕ Cancel
            </button>
          </div>

          {/* Address Label Pills */}
          <div className="mt-5">
            <label className="block text-xs font-semibold text-neutral-700">Address Type</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {['Home', 'Office', 'Other'].map((type) => {
                const isSelected = form.label === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setForm({ ...form, label: type })}
                    className={`rounded-lg px-4 py-1.5 text-xs font-medium transition ${
                      isSelected
                        ? 'bg-[#7A1C24] text-white shadow-xs'
                        : 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                    }`}
                  >
                    {type}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-neutral-700">Full Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Denish Ahalpara"
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700">Mobile Number *</label>
              <input
                type="tel"
                required
                placeholder="10-digit mobile number"
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-neutral-700">Flat, House no., Building, Street *</label>
              <input
                type="text"
                required
                placeholder="e.g. 102, Shivalik Residency, Ring Road"
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                value={form.line1}
                onChange={(e) => setForm({ ...form, line1: e.target.value })}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-neutral-700">Area, Colony, Landmark (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Near City Center Mall"
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                value={form.line2}
                onChange={(e) => setForm({ ...form, line2: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700">City / Town *</label>
              <input
                type="text"
                required
                placeholder="e.g. Surat / Ahmedabad"
                className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#7A1C24] focus:outline-none"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700">State *</label>
              <select
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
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
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
              />
            </div>
          </div>

          <div className="mt-5 border-t border-neutral-100 pt-4">
            <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                className="accent-[#7A1C24] rounded"
              />
              <span>Set as default delivery address</span>
            </label>
          </div>

          <div className="mt-6 flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
            <button
              type="button"
              className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#7A1C24] px-6 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#61151C] transition"
            >
              {editingId ? 'Update Address' : 'Save Address'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
