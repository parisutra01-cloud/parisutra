import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../api/client.js';
import { DESIGN_IMAGE_SOURCES } from '../../../data/designImageSources.js';
import { getUploadConfig, uploadImage } from '../../../utils/cloudinaryUpload.js';

const PAGE_SIZE = 24;

export default function AdminDesignImagesPage() {
  const [overrides, setOverrides] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState('');
  const [uploadConfig, setUploadConfig] = useState({ enabled: false });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyPath, setBusyPath] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [overrideResult, categoryResult, config] = await Promise.all([
        api('/cms/design-images'),
        api('/categories/manage'),
        getUploadConfig(),
      ]);
      setOverrides(overrideResult.items || []);
      const activeCategories = (categoryResult.categories || []).filter((item) => item.isActive !== false);
      setCategories(activeCategories);
      setCategoryId((current) => activeCategories.some((item) => item._id === current) ? current : activeCategories[0]?._id || '');
      setUploadConfig(config);
    } catch (err) {
      setError(err.message || 'Could not load design images.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const overrideMap = useMemo(() => new Map(overrides.map((item) => [item.sourcePath, item])), [overrides]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return DESIGN_IMAGE_SOURCES.filter((path) => !term || path.toLowerCase().includes(term));
  }, [search]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function replaceImage(sourcePath, file) {
    if (!file) return;
    if (!categoryId) {
      setError('Create or activate a product category before uploading a design image.');
      return;
    }
    setBusyPath(sourcePath);
    setError('');
    setNotice('');
    try {
      const uploaded = await uploadImage(file, categoryId, uploadConfig);
      const { item } = await api('/cms/design-images', {
        method: 'PUT',
        body: JSON.stringify({ sourcePath, imageUrl: uploaded.secureUrl }),
      });
      setOverrides((current) => [...current.filter((entry) => entry.sourcePath !== sourcePath), item]);
      setNotice(`Updated ${sourcePath}. It will appear across the storefront on refresh.`);
    } catch (err) {
      setError(err.message || 'Could not update this design image.');
    } finally {
      setBusyPath('');
    }
  }

  async function resetImage(item) {
    setBusyPath(item.sourcePath);
    setError('');
    setNotice('');
    try {
      await api(`/cms/design-images/${item._id}`, { method: 'DELETE' });
      setOverrides((current) => current.filter((entry) => entry._id !== item._id));
      setNotice(`Restored the original image for ${item.sourcePath}.`);
    } catch (err) {
      setError(err.message || 'Could not restore the original image.');
    } finally {
      setBusyPath('');
    }
  }

  return (
    <section className="mx-auto max-w-7xl space-y-5">
      <nav className="flex items-center gap-2 text-xs text-[#526176]"><Link to="/admin/content" className="hover:text-[#8E1428]">Content</Link><span>›</span><span className="font-semibold text-[#24344D]">Design Images</span></nav>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#B01634]">Storefront appearance</p>
          <h1 className="mt-1 font-serif text-3xl text-[#800020]">Design Images</h1>
          <p className="mt-2 max-w-2xl text-sm text-[#64748B]">Replace static banners, category artwork, story photos and page backgrounds. Product photos remain managed from Products; carousel banners remain in Banners.</p>
        </div>
        <label className="text-xs font-semibold text-[#526176]">Upload images to
          <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className="ml-2 rounded-lg border border-[#E7DADC] bg-white px-3 py-2 text-sm" disabled={!categories.length}>
            {!categories.length && <option value="">No active categories</option>}
            {categories.map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EFE3E4] bg-white p-4">
        <p className="text-xs text-[#64748B]">{overrides.length} of {DESIGN_IMAGE_SOURCES.length} images customized</p>
        <div className="flex gap-2"><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} aria-label="Search design images" placeholder="Search file path…" className="w-64 rounded-lg border border-[#E7DADC] px-3 py-2 text-sm" /><button type="button" onClick={load} disabled={loading} className="rounded-lg border border-[#E7DADC] px-3 py-2 text-xs font-semibold text-[#526176] disabled:opacity-50">{loading ? 'Loading…' : 'Refresh'}</button></div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
      {!uploadConfig.enabled && !loading && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Image upload needs Cloudinary credentials on the server. Configure them to replace design images.</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map((sourcePath) => {
          const saved = overrideMap.get(sourcePath);
          const busy = busyPath === sourcePath;
          return (
            <article key={sourcePath} className="overflow-hidden rounded-xl border border-[#EFE3E4] bg-white shadow-sm">
              <div className="relative aspect-[16/9] bg-[#F8F1EF]">
                <img src={saved?.imageUrl || sourcePath} alt="" className="h-full w-full object-cover" />
                {saved && <span className="absolute left-2 top-2 rounded-full bg-emerald-700 px-2.5 py-1 text-[10px] font-semibold text-white">Customized</span>}
              </div>
              <div className="space-y-3 p-4">
                <p className="break-all font-mono text-[11px] text-[#526176]">{sourcePath}</p>
                <div className="flex items-center justify-between gap-2">
                  <label className="cursor-pointer rounded-lg bg-[#8E1428] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6E1021] has-[:disabled]:opacity-50">
                    {busy ? 'Uploading…' : saved ? 'Replace image' : 'Upload replacement'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" disabled={busy || loading || !uploadConfig.enabled || !categoryId} className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; replaceImage(sourcePath, file); }} />
                  </label>
                  {saved && <button type="button" onClick={() => resetImage(saved)} disabled={busy} className="rounded-lg border border-[#E7DADC] px-3 py-2 text-xs font-semibold text-[#526176] disabled:opacity-50">Restore original</button>}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {!loading && visible.length === 0 && <p className="rounded-xl border border-[#EFE3E4] bg-white p-8 text-center text-sm text-[#64748B]">No design images match this search.</p>}
      {pages > 1 && <div className="flex items-center justify-between rounded-xl border border-[#EFE3E4] bg-white px-4 py-3 text-xs"><span>Page {page} of {pages} · {filtered.length} images</span><div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded border px-3 py-1.5 disabled:opacity-40">Previous</button><button type="button" disabled={page >= pages} onClick={() => setPage((value) => Math.min(pages, value + 1))} className="rounded border px-3 py-1.5 disabled:opacity-40">Next</button></div></div>}
    </section>
  );
}
