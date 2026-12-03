import { useEffect, useState } from 'react';
import { api } from '../../../api/client.js';

const blank = () => ({ name: '', sku: '', price: '', comparePrice: '', stock: 0, color: '', width: '', image: '', isActive: true });
const field = 'w-full rounded-lg border border-[#ead9de] bg-white px-3 py-2 text-sm text-[#33242a]';

export default function AdminVariationsPage() {
  const [products, setProducts] = useState([]);
  const [selected, setSelected] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { api('/products/manage?limit=100').then(({ products: list = [] }) => { setProducts(list); if (list[0]) setSelected(String(list[0]._id)); }).catch((e) => setError(e.message)).finally(() => setLoading(false)); }, []);
  useEffect(() => { const product = products.find((p) => String(p._id) === selected); setRows((product?.variations || []).map((v) => ({ name: v.name || '', sku: v.sku || '', price: v.price ?? '', comparePrice: v.comparePrice ?? '', stock: v.stock ?? 0, color: v.attributes?.color || '', width: v.attributes?.width || '', image: v.image || '', isActive: v.isActive !== false }))); }, [selected, products]);
  const update = (index, key, value) => setRows((prev) => prev.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const save = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      const { product } = await api(`/products/${selected}/variations`, { method: 'PUT', body: JSON.stringify({ variations: rows.map(({ name, sku, price, comparePrice, stock, color, width, image, isActive }) => ({ name, sku, price: Number(price), comparePrice: comparePrice === '' ? undefined : Number(comparePrice), stock: Number(stock), attributes: { color, width }, image, isActive })) }) });
      setProducts((prev) => prev.map((p) => p._id === product._id ? { ...p, variations: product.variations } : p));
      setNotice('Variations saved.');
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };
  return <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
    <header><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#a0193c]">Product catalog</p><h1 className="mt-1 text-3xl font-semibold text-[#641a2e]">Product variations</h1><p className="mt-2 text-sm text-slate-600">Manage separate color or width variants, prices, inventory and optional images for each product.</p></header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <section className="rounded-2xl border border-[#eddfe3] bg-white p-4 sm:p-6">
      <label className="block max-w-xl text-sm font-medium">Product<select className={`${field} mt-1`} value={selected} disabled={loading} onChange={(e) => setSelected(e.target.value)}>{products.map((p) => <option key={p._id} value={p._id}>{p.title}</option>)}</select></label>
      {loading ? <p className="py-8 text-sm text-slate-500">Loading products…</p> : !products.length ? <p className="py-8 text-sm text-slate-500">No products found.</p> : <>
        <div className="mt-5 space-y-4">{rows.map((row, i) => <article key={i} className="rounded-xl border border-[#f0e5e8] p-4">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-[#641a2e]">Variant {i + 1}</h2><button type="button" onClick={() => setRows((prev) => prev.filter((_, n) => n !== i))} className="text-sm text-red-700">Remove</button></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['name','Variant name'],['sku','SKU'],['price','Price'],['comparePrice','Compare price'],['stock','Stock'],['color','Color'],['width','Width / size'],['image','Image URL (optional)']].map(([key,label]) => <label key={key} className="text-xs font-medium text-slate-600">{label}<input className={`${field} mt-1`} type={['price','comparePrice','stock'].includes(key) ? 'number' : 'text'} min={key === 'stock' ? 0 : key === 'price' ? 0.01 : undefined} step={key === 'stock' ? 1 : 'any'} value={row[key]} onChange={(e) => update(i,key,e.target.value)} /></label>)}</div>
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={row.isActive} onChange={(e) => update(i,'isActive',e.target.checked)} />Available</label>
        </article>)}</div>
        <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => setRows((prev) => [...prev, blank()])} className="rounded-lg border border-[#8e1838] px-4 py-2 text-sm font-semibold text-[#8e1838]">Add variant</button><button type="button" disabled={saving} onClick={save} className="rounded-lg bg-[#8e1838] px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save variants'}</button></div>
        <p className="mt-4 text-xs text-slate-500">Variants are saved to the product record. Checkout currently remains limited to the existing product level; variant selection and variant stock reservation need a separate checkout update.</p>
      </>}
    </section>
  </main>;
}
