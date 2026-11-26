import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminIcon from '../../../components/admin/AdminIcons.jsx';
import { api } from '../../../api/client.js';
import { STOCK_STATUS, formatQty } from '../../../utils/inventory.js';

/*
 * Inventory Reports: current-stock summary from GET /api/products/inventory, plus the durable
 * stock movement ledger from GET /api/products/inventory/movements.
 */

const card = 'bg-white rounded-2xl border border-[#EFE0E4] shadow-[0_2px_10px_rgba(142,24,56,0.03)]';
const LIST_SIZE = 8;
const HISTORY_SIZE = 10;
const SOURCES = [
  ['', 'All changes'],
  ['adjust', 'Manual adjustment'],
  ['product_edit', 'Product edit'],
  ['reserve', 'Reserved'],
  ['restore', 'Restored'],
  ['release', 'Released'],
];
const SOURCE_LABEL = Object.fromEntries(SOURCES.filter(([value]) => value));

function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function ProductList({ title, testId, filter, items, total, empty }) {
  return (
    <section className={`${card} overflow-hidden`} data-testid={testId}>
      <div className="px-4 py-3 border-b border-[#F3E6EA] flex items-center justify-between gap-3">
        <h2 className="text-[13.5px] font-bold text-[#8E1838]">{title}</h2>
        <Link to={`/admin/products/inventory?stock=${filter}&sort=stock-asc`} className="text-[12px] font-semibold text-[#A91D48] hover:underline whitespace-nowrap">
          View all ({total ?? 0})
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-6 text-[12.5px] text-[#8C7076]">{empty}</p>
      ) : (
        <ul className="divide-y divide-[#F5EAEC] text-[12px]">
          {items.map((p) => (
            <li key={p._id} data-testid="report-row" className="px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/admin/products/${p._id}/edit`} className="font-semibold text-[#2C1E21] hover:text-[#A91D48] break-words">{p.title}</Link>
                <p className="text-[11px] text-[#8C7076] break-all">SKU: {p.sku || '—'}{!p.isActive && ' · Inactive'}</p>
              </div>
              <div className="text-right shrink-0">
                <span className={`block font-bold text-[13px] ${STOCK_STATUS[p.stockStatus]?.text || ''}`}>{formatQty(p.stock)} {p.unit}</span>
                <span className="block text-[10.5px] text-[#8C7076]">alert at ≤ {formatQty(p.lowStockAlert)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function AdminInventoryReportsPage() {
  const [state, setState] = useState({ loading: true, error: '', stats: null, low: [], out: [] });
  const [history, setHistory] = useState({ loading: true, error: '', movements: [], pagination: null });
  const [productId, setProductId] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState([]);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    Promise.all([
      api(`/products/inventory?stock=low&sort=stock-asc&limit=${LIST_SIZE}`),
      api(`/products/inventory?stock=out&sort=stock-asc&limit=${LIST_SIZE}`),
      api('/products/inventory?sort=title-asc&limit=100'),
    ])
      .then(([low, out, catalog]) => {
        setState({ loading: false, error: '', stats: low.stats, low: low.products, out: out.products });
        setProducts(catalog.products || []);
      })
      .catch((err) => setState((s) => ({ ...s, loading: false, error: err.message || 'Could not load the inventory summary.' })));
  }, []);

  const loadHistory = useCallback(() => {
    setHistory((s) => ({ ...s, loading: true, error: '' }));
    const params = new URLSearchParams({ page: String(page), limit: String(HISTORY_SIZE) });
    if (productId) params.set('product', productId);
    if (source) params.set('source', source);
    api(`/products/inventory/movements?${params}`)
      .then((data) => setHistory({ loading: false, error: '', movements: data.movements || [], pagination: data.pagination }))
      .catch((err) => setHistory((s) => ({ ...s, loading: false, error: err.message || 'Could not load stock history.' })));
  }, [page, productId, source]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const { stats } = state;
  const tiles = [
    ['All products', stats?.total, 'all'],
    ['In stock', stats?.inStock, 'in'],
    ['Low stock', stats?.lowStock, 'low'],
    ['Out of stock', stats?.outOfStock, 'out'],
    ['Not tracked', stats?.notTracked, 'untracked'],
  ];

  return (
    <div className="space-y-5" data-testid="inventory-report">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#FDF2F5] border border-[#F3DCE2] flex items-center justify-center text-[#A91D48] shrink-0">
          <AdminIcon name="box" size={22} />
        </div>
        <div className="min-w-0">
          <h1 className="text-[22px] sm:text-[24px] font-bold text-[#8E1838] leading-tight" style={{ fontFamily: "'Playfair Display', Georgia, serif" }}>
            Inventory Reports
          </h1>
          <p className="text-[12.5px] text-[#7A6268] mt-0.5">Current stock and the recorded history of every stock change.</p>
        </div>
      </div>

      {state.error ? (
        <div className={`${card} p-8 text-center`}>
          <p role="alert" className="text-[12.5px] font-semibold text-[#C92A52]">{state.error}</p>
          <button type="button" onClick={load} className="mt-3 px-4 py-2 rounded-xl border border-[#E6D3D8] text-[#8E1838] text-[12px] font-semibold cursor-pointer">Try again</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" aria-busy={state.loading}>
            {tiles.map(([label, value, key]) => (
              <Link key={key} to={`/admin/products/inventory${key === 'all' ? '' : `?stock=${key}`}`} className={`${card} p-3.5 hover:border-[#DCA2B0]`}>
                <span className="block text-[11.5px] font-medium text-[#7A6268]">{label}</span>
                <span data-testid={`report-kpi-${key}`} className="block text-[21px] font-bold text-[#2C1E21] leading-none mt-1">{value ?? '—'}</span>
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ProductList title="Low stock" testId="report-low" filter="low" items={state.low} total={stats?.lowStock} empty={state.loading ? 'Loading…' : 'No tracked products are at or below their alert level.'} />
            <ProductList title="Out of stock" testId="report-out" filter="out" items={state.out} total={stats?.outOfStock} empty={state.loading ? 'Loading…' : 'No tracked products are out of stock.'} />
          </div>
        </>
      )}

      <section className={`${card} overflow-hidden`} data-testid="movement-history">
        <div className="px-4 py-3 border-b border-[#F3E6EA] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[13.5px] font-bold text-[#8E1838]">Stock movement history</h2>
            <p className="text-[11.5px] text-[#8C7076] mt-0.5">Saved with each successful stock change. Trends and sales-by-product are not part of this report.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter history by product"
              value={productId}
              onChange={(e) => { setProductId(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6D3D8] bg-white text-[12px] text-[#2C1E21]"
            >
              <option value="">All products</option>
              {products.map((p) => <option key={p._id} value={p._id}>{p.title}</option>)}
            </select>
            <select
              aria-label="Filter history by source"
              value={source}
              onChange={(e) => { setSource(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6D3D8] bg-white text-[12px] text-[#2C1E21]"
            >
              {SOURCES.map(([value, label]) => <option key={value || 'all'} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        {history.error ? (
          <div className="px-4 py-6 text-center">
            <p role="alert" className="text-[12.5px] font-semibold text-[#C92A52]">{history.error}</p>
            <button type="button" onClick={loadHistory} className="mt-3 px-4 py-2 rounded-xl border border-[#E6D3D8] text-[#8E1838] text-[12px] font-semibold cursor-pointer">Try again</button>
          </div>
        ) : history.loading ? (
          <p className="px-4 py-6 text-[12.5px] text-[#8C7076]">Loading stock history…</p>
        ) : history.movements.length === 0 ? (
          <p className="px-4 py-6 text-[12.5px] text-[#8C7076]" data-testid="movement-empty">No stock movements match this filter.</p>
        ) : (
          <ul className="divide-y divide-[#F5EAEC]">
            {history.movements.map((row) => (
              <li key={row._id} data-testid="movement-row" className="px-4 py-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#2C1E21] break-words">{row.product?.title || 'Deleted product'}</p>
                  <p className="text-[11px] text-[#8C7076] mt-0.5">
                    {SOURCE_LABEL[row.source] || row.source}
                    {row.actor?.name ? ` · ${row.actor.name}` : ' · System'}
                    {' · '}{formatWhen(row.timestamp)}
                  </p>
                  <p className="text-[12px] text-[#4A3439] mt-1 break-words">{row.reason}</p>
                </div>
                <div className="text-right shrink-0">
                  <span className={`block text-[13px] font-bold ${row.delta < 0 ? 'text-[#C92A52]' : 'text-[#1D8852]'}`}>
                    {row.delta > 0 ? '+' : ''}{formatQty(row.delta)}
                  </span>
                  <span className="block text-[10.5px] text-[#8C7076]">{formatQty(row.previousStock)} → {formatQty(row.newStock)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
        {history.pagination && history.pagination.pages > 1 && (
          <div className="px-4 py-3 border-t border-[#F3E6EA] flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((n) => Math.max(1, n - 1))}
              className="px-3 py-1.5 rounded-lg border border-[#E6D3D8] text-[12px] font-semibold text-[#8E1838] disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <span className="text-[11.5px] text-[#8C7076]">Page {history.pagination.page} of {history.pagination.pages}</span>
            <button
              type="button"
              disabled={page >= history.pagination.pages}
              onClick={() => setPage((n) => n + 1)}
              className="px-3 py-1.5 rounded-lg border border-[#E6D3D8] text-[12px] font-semibold text-[#8E1838] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
