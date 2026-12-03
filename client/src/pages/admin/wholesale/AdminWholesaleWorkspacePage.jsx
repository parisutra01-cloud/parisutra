import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../../api/client.js';

const MODULES = {
  overview: { title: 'Wholesale overview', description: 'Live activity from wholesale enquiries, customers, catalog and sales records.' },
  customers: { title: 'Wholesale customers', description: 'Customer accounts are grouped from submitted wholesale enquiries.' },
  'bulk-orders': { title: 'Bulk orders', description: 'Track wholesale orders and update their fulfilment status.' },
  'price-lists': { title: 'Price lists', description: 'Create and manage discount tiers and minimum order quantities.' },
  catalog: { title: 'Wholesale product catalog', description: 'Choose active store products and set their wholesale price and minimum quantity.' },
  quotations: { title: 'Quotations', description: 'Create product quotations and track them through approval and conversion.' },
  credit: { title: 'Credit & payments', description: 'Manage customer credit accounts and record received payments.' },
  reports: { title: 'Wholesale reports', description: 'Live summaries based on saved enquiries and wholesale records.' },
};

const RECORD_MODULES = {
  'bulk-orders': { kind: 'bulk-order', fields: ['companyName', 'contactName', 'email', 'phone', 'productId', 'quantity', 'priceListId', 'notes'] },
  'price-lists': { kind: 'price-list', fields: ['name', 'discountPercent', 'minOrderQuantity'] },
  quotations: { kind: 'quote', fields: ['companyName', 'contactName', 'email', 'phone', 'productId', 'quantity', 'priceListId', 'notes'] },
  credit: { kind: 'credit-account', fields: ['companyName', 'email', 'amount'] },
  payment: { kind: 'payment', fields: ['companyName', 'email', 'amount', 'method', 'reference', 'notes'] },
};

const FIELD_LABELS = {
  name: 'Price list name', companyName: 'Company', contactName: 'Contact name', email: 'Email', phone: 'Phone',
  productId: 'Wholesale product', priceListId: 'Price list (optional)', quantity: 'Quantity', notes: 'Notes', discountPercent: 'Discount (%)',
  minOrderQuantity: 'Minimum order quantity', amount: 'Credit limit (₹)', method: 'Payment method', reference: 'Reference',
};

const STATUS_OPTIONS = {
  'bulk-order': ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'],
  'price-list': ['active', 'inactive'],
  quote: ['draft', 'sent', 'accepted', 'rejected', 'converted'],
  'credit-account': ['active', 'on-hold', 'closed'],
  payment: ['received', 'refunded'],
};

function emptyForm(fields) {
  return Object.fromEntries(fields.map((field) => [field, field === 'minOrderQuantity' || field === 'quantity' ? '1' : '']));
}

function Field({ name, value, onChange, products = [], priceLists = [], label: labelOverride }) {
  const label = labelOverride || FIELD_LABELS[name] || name;
  const common = 'w-full rounded-lg border border-[#E7DADC] bg-white px-3 py-2.5 text-sm text-[#24344D] outline-none focus:border-[#8E1428] focus:ring-2 focus:ring-[#8E1428]/10';
  if (name === 'notes') return <label className="block sm:col-span-2"><span className="mb-1 block text-xs font-semibold text-[#526176]">{label}</span><textarea name={name} value={value} onChange={onChange} rows={3} maxLength={2000} className={common} /></label>;
  if (name === 'productId') return (
    <label className="block"><span className="mb-1 block text-xs font-semibold text-[#526176]">{label}</span>
      <select name={name} required value={value} onChange={onChange} className={common}>
        <option value="">Select a product</option>
        {products.map((product) => <option key={product._id} value={product._id}>{product.title} — ₹{product.wholesalePrice}/{product.unit}</option>)}
      </select>
    </label>
  );
  if (name === 'priceListId') return (
    <label className="block"><span className="mb-1 block text-xs font-semibold text-[#526176]">{label}</span>
      <select name={name} value={value} onChange={onChange} className={common}>
        <option value="">Standard catalog price</option>
        {priceLists.filter((item) => item.status === 'active').map((item) => <option key={item._id} value={item._id}>{item.name} — {item.discountPercent}% off, min {item.minOrderQuantity}</option>)}
      </select>
    </label>
  );
  const type = name === 'email' ? 'email' : ['quantity', 'discountPercent', 'minOrderQuantity', 'amount'].includes(name) ? 'number' : name === 'phone' ? 'tel' : 'text';
  const attrs = type === 'number' ? { min: name === 'discountPercent' || name === 'amount' ? 0 : 1, max: name === 'discountPercent' ? 100 : undefined, step: name === 'discountPercent' || name === 'amount' ? '0.01' : '1' } : {};
  return <label className="block"><span className="mb-1 block text-xs font-semibold text-[#526176]">{label}</span><input name={name} type={type} required={['companyName', 'contactName', 'email', 'productId', 'quantity', 'name', 'discountPercent', 'minOrderQuantity', 'amount'].includes(name)} value={value} onChange={onChange} maxLength={name === 'email' ? 254 : 160} className={common} {...attrs} /></label>;
}

function StatCard({ label, value, detail }) {
  return <article className="rounded-xl border border-[#EFE3E4] bg-white p-5 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">{label}</p><p className="mt-2 font-serif text-3xl text-[#800020]">{value}</p>{detail && <p className="mt-1 text-xs text-[#64748B]">{detail}</p>}</article>;
}

export default function AdminWholesaleWorkspacePage() {
  const { pathname } = useLocation();
  const moduleKey = pathname.includes('/customers') ? 'customers'
    : pathname.includes('/bulk-orders') ? 'bulk-orders'
      : pathname.includes('/price-lists') ? 'price-lists'
        : pathname.includes('/product-catalog') ? 'catalog'
          : pathname.includes('/quotations') ? 'quotations'
            : pathname.includes('/credit') ? 'credit'
              : pathname.includes('/reports') ? 'reports' : 'overview';
  const module = MODULES[moduleKey];
  const [data, setData] = useState([]);
  const [stats, setStats] = useState(null);
  const [products, setProducts] = useState([]);
  const [priceLists, setPriceLists] = useState([]);
  const [form, setForm] = useState(() => emptyForm(RECORD_MODULES[moduleKey]?.fields || []));
  const [createKind, setCreateKind] = useState(RECORD_MODULES[moduleKey]?.kind || '');
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [editingCatalog, setEditingCatalog] = useState({});
  const [savingCatalogId, setSavingCatalogId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (moduleKey === 'overview' || moduleKey === 'reports') {
        setStats(await api('/wholesale/stats'));
      } else if (moduleKey === 'customers') {
        const result = await api('/wholesale/customers');
        setData(result.customers || []);
      } else if (moduleKey === 'catalog') {
        const result = await api('/wholesale/catalog');
        setData(result.products || []);
        setEditingCatalog(Object.fromEntries((result.products || []).map((product) => [product._id, {
          wholesalePrice: product.wholesale?.wholesalePrice ?? '',
          minimumQuantity: product.wholesale?.minimumQuantity ?? 1,
          enabled: product.wholesale?.enabled ?? false,
        }])));
      } else if (moduleKey === 'credit') {
        const [accounts, payments] = await Promise.all([
          api('/wholesale/records?kind=credit-account'),
          api('/wholesale/records?kind=payment'),
        ]);
        setData([...(accounts.records || []), ...(payments.records || [])].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
      } else {
        const kind = RECORD_MODULES[moduleKey].kind;
        const result = await api(`/wholesale/records?kind=${kind}`);
        setData(result.records || []);
        if (moduleKey === 'quotations' || moduleKey === 'bulk-orders') {
          const [catalog, lists] = await Promise.all([
            api('/wholesale/catalog/public'),
            api('/wholesale/records?kind=price-list'),
          ]);
          setProducts(catalog.products || []);
          setPriceLists(lists.records || []);
        }
      }
    } catch (err) {
      setError(err.message || 'Wholesale data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [moduleKey]);

  useEffect(() => {
    setForm(emptyForm(RECORD_MODULES[moduleKey]?.fields || []));
    setCreateKind(RECORD_MODULES[moduleKey]?.kind || '');
    setShowForm(false);
    setNotice('');
    load();
  }, [load, moduleKey]);

  const filteredData = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return data;
    return data.filter((item) => [item.companyName, item.contactName, item.email, item.phone, item.name, item.title, item.productTitle, item.sku, item.status]
      .some((value) => String(value || '').toLowerCase().includes(query)));
  }, [data, search]);

  async function createRecord(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api('/wholesale/records', {
        method: 'POST',
        body: JSON.stringify({ ...form, kind: createKind }),
      });
      setForm(emptyForm(RECORD_MODULES[createKind === 'payment' ? 'payment' : moduleKey].fields));
      setShowForm(false);
      setNotice('Saved successfully.');
      await load();
    } catch (err) {
      setError(err.message || 'The record could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(record, status) {
    setError('');
    try {
      await api(`/wholesale/records/${record._id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setData((items) => items.map((item) => item._id === record._id ? { ...item, status } : item));
    } catch (err) {
      setError(err.message || 'Status could not be updated.');
    }
  }

  async function saveCatalog(product) {
    const values = editingCatalog[product._id];
    setSavingCatalogId(product._id);
    setError('');
    setNotice('');
    try {
      await api(`/wholesale/catalog/${product._id}`, { method: 'PUT', body: JSON.stringify({
        wholesalePrice: Number(values.wholesalePrice), minimumQuantity: Number(values.minimumQuantity), enabled: Boolean(values.enabled),
      }) });
      setNotice(`${product.title} wholesale price saved.`);
      await load();
    } catch (err) {
      setError(err.message || 'Catalog entry could not be saved.');
    } finally {
      setSavingCatalogId('');
    }
  }

  function updateCatalog(productId, key, value) {
    setEditingCatalog((current) => ({ ...current, [productId]: { ...current[productId], [key]: value } }));
  }

  const recordModule = RECORD_MODULES[moduleKey];
  const activeFormModule = createKind === 'payment' ? RECORD_MODULES.payment : recordModule;
  const counts = stats?.records || {};
  const amounts = stats?.amounts || {};

  return (
    <section className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 text-xs text-[#7B6670]"><Link to="/admin/wholesale" className="hover:text-[#800020]">Wholesale</Link> / {module.title}</div>
          <h1 className="font-serif text-3xl text-[#800020]">{module.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-[#64748B]">{module.description}</p>
        </div>
        <div className="flex gap-2">
          {recordModule && (moduleKey === 'credit' ? <>
            <button type="button" onClick={() => { setCreateKind('credit-account'); setForm(emptyForm(RECORD_MODULES.credit.fields)); setShowForm(true); }} className="rounded-lg bg-[#8E1428] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#6E1021]">+ Add credit account</button>
            <button type="button" onClick={() => { setCreateKind('payment'); setForm(emptyForm(RECORD_MODULES.payment.fields)); setShowForm(true); }} className="rounded-lg border border-[#8E1428] bg-white px-4 py-2.5 text-xs font-semibold text-[#8E1428] hover:bg-[#FBF5F4]">+ Record payment</button>
          </> : <button type="button" onClick={() => { setCreateKind(recordModule.kind); setForm(emptyForm(recordModule.fields)); setShowForm((value) => !value); }} className="rounded-lg bg-[#8E1428] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#6E1021]">{showForm ? 'Close form' : `+ Add ${moduleKey === 'price-lists' ? 'price list' : moduleKey === 'quotations' ? 'quotation' : 'bulk order'}`}</button>)}
          <button type="button" onClick={load} disabled={loading} className="rounded-lg border border-[#E7DADC] bg-white px-4 py-2.5 text-xs font-semibold text-[#526176] disabled:opacity-50">{loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
      </div>

      {error && <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

      {showForm && recordModule && (
        <form onSubmit={createRecord} className="mt-5 rounded-xl border border-[#EFE3E4] bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-sm font-bold text-[#334155]">New {createKind === 'payment' ? 'payment record' : module.title.replace('Wholesale ', '').replace(/s$/, '')}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeFormModule.fields.map((field) => <Field key={field} name={field} label={createKind === 'payment' && field === 'amount' ? 'Payment amount (₹)' : undefined} value={form[field] ?? ''} products={products} priceLists={priceLists} onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))} />)}
          </div>
          <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-[#E7DADC] px-4 py-2 text-xs font-semibold text-[#526176]">Cancel</button><button disabled={saving} className="rounded-lg bg-[#8E1428] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button></div>
        </form>
      )}

      {(moduleKey === 'overview' || moduleKey === 'reports') && (
        <>
          {loading && <p role="status" className="mt-8 text-sm text-[#64748B]">Loading live wholesale data…</p>}
          {stats && <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Enquiries" value={stats.enquiries ?? 0} detail={`${stats.newEnquiries ?? 0} new enquiries`} />
            <StatCard label="Wholesale customers" value={stats.customers ?? 0} />
            <StatCard label="Active catalog products" value={stats.activeCatalog ?? 0} />
            <StatCard label="Open quotations" value={counts.quote ?? 0} detail={`₹${Number(amounts.quote || 0).toLocaleString('en-IN')} quoted`} />
            <StatCard label="Bulk orders" value={counts['bulk-order'] ?? 0} detail={`₹${Number(amounts['bulk-order'] || 0).toLocaleString('en-IN')} order value`} />
            <StatCard label="Price lists" value={counts['price-list'] ?? 0} />
            <StatCard label="Credit accounts" value={counts['credit-account'] ?? 0} />
            <StatCard label="Payments recorded" value={counts.payment ?? 0} detail={`₹${Number(amounts.payment || 0).toLocaleString('en-IN')} received`} />
          </div>}
          {moduleKey === 'overview' && <div className="mt-6 grid gap-4 md:grid-cols-2">
            <Link to="/admin/wholesale/enquiries" className="rounded-xl border border-[#EFE3E4] bg-white p-5 hover:border-[#D7B0B7]"><h2 className="font-semibold text-[#800020]">Review new enquiries</h2><p className="mt-1 text-xs text-[#64748B]">Reply to businesses asking about wholesale purchasing.</p></Link>
            <Link to="/admin/wholesale/product-catalog" className="rounded-xl border border-[#EFE3E4] bg-white p-5 hover:border-[#D7B0B7]"><h2 className="font-semibold text-[#800020]">Set wholesale prices</h2><p className="mt-1 text-xs text-[#64748B]">Publish products and pricing on the wholesale storefront.</p></Link>
          </div>}
        </>
      )}

      {moduleKey === 'customers' && <>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-[#64748B]">{data.length} unique businesses from saved enquiries</p><input aria-label="Search wholesale customers" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search businesses or email…" className="w-full max-w-sm rounded-lg border border-[#E7DADC] bg-white px-3 py-2 text-sm" /></div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-[#EFE3E4] bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-[#FBF5F4] text-xs uppercase text-[#64748B]"><tr>{['Company', 'Contact', 'Email', 'Phone', 'City', 'Enquiries', 'Last enquiry'].map((col) => <th key={col} className="px-4 py-3">{col}</th>)}</tr></thead><tbody>{filteredData.map((customer) => <tr key={customer.email} className="border-t border-[#F1E8E9]"><td className="px-4 py-3 font-semibold text-[#334155]">{customer.companyName}</td><td className="px-4 py-3">{customer.contactName}</td><td className="px-4 py-3">{customer.email}</td><td className="px-4 py-3">{customer.phone}</td><td className="px-4 py-3">{customer.city || '—'}</td><td className="px-4 py-3">{customer.enquiries}</td><td className="px-4 py-3">{customer.lastEnquiryAt ? new Date(customer.lastEnquiryAt).toLocaleDateString() : '—'}</td></tr>)}</tbody></table>{!loading && !filteredData.length && <p className="p-6 text-center text-sm text-[#64748B]">{search ? 'No matching businesses.' : 'No wholesale customers yet. Customer records appear when a business submits an enquiry.'}</p>}</div>
      </>}

      {moduleKey === 'catalog' && <>
        <p className="mt-6 text-xs text-[#64748B]">Only enabled products with a saved wholesale price appear in the customer wholesale catalog.</p>
        <div className="mt-3 overflow-x-auto rounded-xl border border-[#EFE3E4] bg-white"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-[#FBF5F4] text-xs uppercase text-[#64748B]"><tr>{['Product', 'SKU', 'Store price', 'Wholesale price', 'Minimum quantity', 'Published', ''].map((col) => <th key={col} className="px-4 py-3">{col}</th>)}</tr></thead><tbody>{filteredData.map((product) => <tr key={product._id} className="border-t border-[#F1E8E9]"><td className="px-4 py-3 font-semibold">{product.title}</td><td className="px-4 py-3">{product.sku || '—'}</td><td className="px-4 py-3">₹{product.price}/{product.unit}</td><td className="px-4 py-3"><input aria-label={`Wholesale price for ${product.title}`} type="number" min="0" step="0.01" value={editingCatalog[product._id]?.wholesalePrice ?? ''} onChange={(event) => updateCatalog(product._id, 'wholesalePrice', event.target.value)} className="w-28 rounded border border-[#E7DADC] px-2 py-1.5" /></td><td className="px-4 py-3"><input aria-label={`Minimum quantity for ${product.title}`} type="number" min="1" step="1" value={editingCatalog[product._id]?.minimumQuantity ?? 1} onChange={(event) => updateCatalog(product._id, 'minimumQuantity', event.target.value)} className="w-24 rounded border border-[#E7DADC] px-2 py-1.5" /></td><td className="px-4 py-3"><input aria-label={`Publish ${product.title}`} type="checkbox" checked={Boolean(editingCatalog[product._id]?.enabled)} onChange={(event) => updateCatalog(product._id, 'enabled', event.target.checked)} /></td><td className="px-4 py-3"><button type="button" onClick={() => saveCatalog(product)} disabled={savingCatalogId === product._id || !editingCatalog[product._id]?.wholesalePrice} className="rounded bg-[#8E1428] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{savingCatalogId === product._id ? 'Saving…' : 'Save'}</button></td></tr>)}</tbody></table>{!loading && !filteredData.length && <p className="p-6 text-center text-sm text-[#64748B]">No active store products available.</p>}</div>
      </>}

      {recordModule && <>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-[#64748B]">{data.length} saved records</p><input aria-label={`Search ${module.title}`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records…" className="w-full max-w-sm rounded-lg border border-[#E7DADC] bg-white px-3 py-2 text-sm" /></div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-[#EFE3E4] bg-white"><table className="w-full min-w-[820px] text-left text-sm"><thead className="bg-[#FBF5F4] text-xs uppercase text-[#64748B]"><tr>{['Name / company', 'Contact', 'Product / details', 'Amount / terms', 'Status', 'Created'].map((col) => <th key={col} className="px-4 py-3">{col}</th>)}</tr></thead><tbody>{filteredData.map((record) => <tr key={record._id} className="border-t border-[#F1E8E9] align-top"><td className="px-4 py-3 font-semibold text-[#334155]">{record.name || record.companyName}{record.kind === 'payment' && <p className="text-[10px] font-normal uppercase text-[#8E1428]">Payment</p>}{record.kind === 'credit-account' && <p className="text-[10px] font-normal uppercase text-[#64748B]">Credit account</p>}{record.notes && <p className="mt-1 max-w-xs whitespace-pre-wrap text-xs font-normal text-[#64748B]">{record.notes}</p>}</td><td className="px-4 py-3">{record.contactName || '—'}<p className="text-xs text-[#64748B]">{record.email}</p>{record.phone && <p className="text-xs text-[#64748B]">{record.phone}</p>}</td><td className="px-4 py-3">{record.productTitle || (record.discountPercent != null ? `${record.discountPercent}% discount · min ${record.minOrderQuantity}` : record.method || '—')}{record.quantity && <p className="text-xs text-[#64748B]">Qty {record.quantity}</p>}{record.reference && <p className="text-xs text-[#64748B]">Ref: {record.reference}</p>}</td><td className="px-4 py-3">{moduleKey === 'price-lists' ? `Minimum ${record.minOrderQuantity} units` : `₹${Number(record.amount || 0).toLocaleString('en-IN')}`}{record.unitPrice != null && <p className="text-xs text-[#64748B]">₹{record.unitPrice} each</p>}</td><td className="px-4 py-3"><select aria-label={`Status for ${record.name || record.companyName}`} value={record.status} onChange={(event) => changeStatus(record, event.target.value)} className="rounded border border-[#E7DADC] bg-white px-2 py-1.5 text-xs capitalize">{(STATUS_OPTIONS[record.kind] || [record.status]).map((status) => <option key={status} value={status}>{status}</option>)}</select></td><td className="px-4 py-3 text-xs text-[#64748B]">{new Date(record.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table>{!loading && !filteredData.length && <p className="p-6 text-center text-sm text-[#64748B]">{search ? 'No matching records.' : `No ${module.title.toLowerCase()} have been saved yet.`}</p>}</div>
      </>}
      {loading && moduleKey !== 'overview' && moduleKey !== 'reports' && <p role="status" className="mt-5 text-sm text-[#64748B]">Loading {module.title.toLowerCase()}…</p>}
    </section>
  );
}
