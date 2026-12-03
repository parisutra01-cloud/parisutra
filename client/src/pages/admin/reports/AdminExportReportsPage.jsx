import { useState } from 'react';
import { apiDownload } from '../../../api/client.js';

const dateValue = (date) => { const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 10); };
const input = 'rounded-lg border border-[#ead9de] bg-white px-3 py-2 text-sm';
const exportsList = [
  ['orders', 'Orders', 'Order date, customer, order/payment status and total.'],
  ['sales', 'Paid sales', 'Paid, non-cancelled orders only.'],
  ['products', 'Products', 'Catalog and stock fields; internal cost is excluded.'],
  ['customers', 'Customers', 'Customer contact details and join date.'],
];
export default function AdminExportReportsPage() {
  const today = new Date(); const [from, setFrom] = useState(dateValue(new Date(today.getTime() - 29 * 86400000))); const [to, setTo] = useState(dateValue(today));
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const download = async (type) => { setBusy(type); setError(''); setNotice(''); try { const result = await apiDownload(`/reports/export?type=${type}&from=${from}&to=${to}`); setNotice(`${result.filename} downloaded.`); } catch (e) { setError(e.message); } finally { setBusy(''); } };
  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#a0193c]">Data tools</p><h1 className="mt-1 text-3xl font-semibold text-[#641a2e]">Report exports</h1><p className="mt-2 text-sm text-slate-600">Download current database records as CSV. Exports are admin-only and capped at 10,000 rows.</p></header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-[#eddfe3] bg-white p-4"><label className="text-xs font-medium">From<input className={`${input} mt-1 block`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label className="text-xs font-medium">To<input className={`${input} mt-1 block`} type="date" value={to} min={from} max={dateValue(new Date())} onChange={(e) => setTo(e.target.value)} /></label><p className="text-xs text-slate-500">Date filters apply to orders and customer join date. Product export includes all products.</p></section>
    <section className="grid gap-4 sm:grid-cols-2">{exportsList.map(([type,title,description]) => <article key={type} className="flex flex-col justify-between gap-5 rounded-2xl border border-[#eddfe3] bg-white p-5"><div><h2 className="text-lg font-semibold text-[#641a2e]">{title}</h2><p className="mt-2 text-sm text-slate-600">{description}</p></div><button disabled={Boolean(busy)} onClick={() => download(type)} className="self-start rounded-lg bg-[#8e1838] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy === type ? 'Preparing CSV…' : 'Download CSV'}</button></article>)}</section>
  </main>;
}
