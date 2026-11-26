import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminIcon } from '../../components/admin/AdminIcons.jsx';
import { api } from '../../api/client.js';
import { getUploadConfig, uploadImage } from '../../utils/cloudinaryUpload.js';

const PAGE_SIZE = 24;
const formatBytes = (bytes = 0) => bytes <= 0
  ? '0 bytes'
  : bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function AdminMediaPage() {
  const [assets, setAssets] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const fileInputRef = useRef(null);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (categoryFilter !== 'all') {
        const selected = categories.find((category) => category._id === categoryFilter);
        if (selected) params.set('category', selected.slug);
      }
      const result = await api(`/uploads/assets?${params}`);
      setAssets(result.assets || []);
      setTotal(result.total || 0);
      setPages(result.pages || 1);
    } catch (err) {
      setError(err.message || 'Could not load media.');
    } finally {
      setLoading(false);
    }
  }, [page, categoryFilter, categories]);

  useEffect(() => {
    let active = true;
    Promise.all([api('/categories/manage'), getUploadConfig()])
      .then(([categoryResult, uploadConfig]) => {
        if (!active) return;
        const activeCategories = (categoryResult.categories || []).filter((category) => category.isActive !== false);
        setCategories(activeCategories);
        setCategoryId((current) => current || activeCategories[0]?._id || '');
        setConfig(uploadConfig);
      })
      .catch((err) => { if (active) setError(err.message || 'Could not load media settings.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => { loadAssets(); }, [loadAssets]);

  const handleUpload = async (event) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selected.length) return;
    if (!categoryId) {
      setError('Create or activate a category before uploading images.');
      return;
    }
    setUploading(true);
    setError('');
    let completed = 0;
    for (const file of selected) {
      try {
        await uploadImage(file, categoryId, config || {});
        completed += 1;
      } catch (err) {
        setError(err.message || `Could not upload ${file.name}.`);
        break;
      }
    }
    setUploading(false);
    if (completed) {
      setPage(1);
      setMessage(`Uploaded ${completed} image${completed === 1 ? '' : 's'} and saved to the media library.`);
      await loadAssets();
    }
  };

  const handleDelete = async (asset) => {
    if (!window.confirm(`Delete ${asset.publicId}?`)) return;
    setError('');
    try {
      await api(`/uploads/assets/${asset._id}`, { method: 'DELETE' });
      setMessage('Image deleted.');
      await loadAssets();
    } catch (err) {
      setError(err.message || 'Could not delete this image.');
    }
  };

  const visibleAssets = assets.filter((asset) => {
    const name = asset.publicId?.split('/').pop() || asset.publicId || '';
    return !query || name.toLowerCase().includes(query.trim().toLowerCase());
  });
  const usedBytes = assets.reduce((sum, asset) => sum + (asset.bytes || 0), 0);

  return (
    <div className="space-y-5">
      <nav className="flex items-center gap-1.5 text-xs font-medium text-[#2A476E]">
        <span>›</span><Link to="/admin/wholesale" className="hover:underline">Wholesale</Link>
        <span>›</span><Link to="/admin/content" className="hover:underline">Content</Link>
        <span>›</span><span className="font-semibold text-[#1E3A5F]">Media Library</span>
      </nav>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FCECEF] text-[#B01634]"><AdminIcon name="image" className="h-6 w-6" /></div>
          <div>
            <h1 className="font-serif text-2xl font-bold text-[#B01634] md:text-3xl">Media Library</h1>
            <p className="mt-0.5 text-xs text-[#2A476E]">Manage uploaded images used across your store.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-[#475569]" htmlFor="media-upload-category">Upload to</label>
          <select id="media-upload-category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className="max-w-48 rounded-lg border border-[#EAE2E0] bg-white px-3 py-2 text-xs text-[#1E3A5F]">
            <option value="">Select category</option>
            {categories.map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}
          </select>
          <input ref={fileInputRef} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.avif,image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={handleUpload} className="hidden" />
          <button type="button" disabled={uploading || !config?.enabled || !categoryId} onClick={() => fileInputRef.current?.click()} className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#8E1428] to-[#D4224E] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50">
            <AdminIcon name="plus" className="h-4 w-4" />{uploading ? 'Uploading…' : 'Upload Images'}
          </button>
        </div>
      </div>

      {!config?.enabled && !loading && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">Image uploads are unavailable because the server has no media storage configured. Existing saved media can still be viewed.</div>}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-800">{message}</div>}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-[#EFE3E4] bg-white p-4"><p className="text-[11px] text-[#475569]">Images in library</p><p className="mt-1 text-2xl font-bold text-[#1E3A5F]">{total}</p></div>
        <div className="rounded-2xl border border-[#EFE3E4] bg-white p-4"><p className="text-[11px] text-[#475569]">Current page storage</p><p className="mt-1 text-2xl font-bold text-[#1E3A5F]">{formatBytes(usedBytes)}</p></div>
        <div className="col-span-2 rounded-2xl border border-[#EFE3E4] bg-white p-4 lg:col-span-1"><p className="text-[11px] text-[#475569]">Allowed formats</p><p className="mt-1 text-sm font-semibold text-[#1E3A5F]">JPG, PNG, WEBP, GIF, AVIF · max 5 MB</p></div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#EFE3E4] bg-white p-3">
        <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[#EAE2E0] bg-[#FAF8F7] px-3 py-2"><AdminIcon name="search" className="h-4 w-4 text-[#2A476E]" /><input aria-label="Search current page" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search this page by file name…" className="w-full bg-transparent text-xs text-[#1E3A5F] focus:outline-none" /></div>
        <select aria-label="Filter category" value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setPage(1); }} className="rounded-lg border border-[#EAE2E0] bg-white px-3 py-2 text-xs text-[#1E3A5F]"><option value="all">All categories</option>{categories.map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}</select>
        <button type="button" onClick={() => setQuery('')} className="rounded-lg border border-[#E5B8C2] bg-[#FCEEEF] px-3.5 py-2 text-xs font-semibold text-[#B01634]">Clear search</button>
      </div>

      <section className="rounded-2xl border border-[#EFE3E4] bg-white p-4 shadow-sm" aria-label="Saved images">
        {loading ? <p className="py-12 text-center text-sm text-[#64748B]">Loading saved images…</p> : visibleAssets.length === 0 ? <div className="py-12 text-center"><p className="text-sm font-semibold text-[#1E3A5F]">{assets.length ? 'No images match your search.' : 'No saved images yet.'}</p><p className="mt-1 text-xs text-[#64748B]">{assets.length ? 'Try a different file name.' : 'Choose a category and upload an image to get started.'}</p></div> : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
            {visibleAssets.map((asset) => {
              const name = asset.publicId?.split('/').pop() || asset.publicId;
              return <article key={asset._id} className="group overflow-hidden rounded-xl border border-[#EFE3E4] bg-white p-2 hover:border-[#B01634]/40 hover:shadow-md">
                <a href={asset.secureUrl} target="_blank" rel="noreferrer" className="block aspect-[4/3] overflow-hidden rounded-lg bg-[#FAF5F4]"><img src={asset.secureUrl} alt={name} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" /></a>
                <div className="mt-2"><p title={name} className="truncate text-[11px] font-bold text-[#1E3A5F]">{name}</p><p className="mt-0.5 truncate text-[9px] text-[#64748B]">{asset.category?.name || 'Uncategorized'} · {formatBytes(asset.bytes)}</p>
                  <button type="button" onClick={() => handleDelete(asset)} className="mt-2 text-[10px] font-semibold text-[#B01634] hover:underline">Delete</button>
                </div>
              </article>;
            })}
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#EFE3E4] pt-4 text-xs text-[#1E3A5F]">
          <span>{total ? `Page ${page} of ${pages} · ${total} saved image${total === 1 ? '' : 's'}` : '0 saved images'}</span>
          <div className="flex items-center gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded border border-[#EAE2E0] px-3 py-1.5 disabled:opacity-40">Previous</button><button type="button" disabled={page >= pages || loading} onClick={() => setPage((value) => Math.min(pages, value + 1))} className="rounded border border-[#EAE2E0] px-3 py-1.5 disabled:opacity-40">Next</button></div>
        </div>
      </section>
    </div>
  );
}
