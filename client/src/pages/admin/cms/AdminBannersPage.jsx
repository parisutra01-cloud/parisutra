import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../api/client.js';
import CmsEditor from '../../../components/admin/CmsEditor.jsx';
import CloudinaryUploadField from '../../../components/CloudinaryUploadField.jsx';
import { discardUploadedAsset } from '../../../utils/cloudinaryUpload.js';

/** Editor identity: a banner at a given version, or a new banner (QA-01). */
const editorKey = (banner) => (banner?._id ? `${banner._id}:${banner.__v ?? 0}` : 'new');

const FIELDS = [
  { name: 'title', label: 'Title', required: true },
  { name: 'subtitle', label: 'Subtitle' },
  { name: 'imageUrl', label: 'Image URL (Cloudinary)', required: true },
  { name: 'ctaLabel', label: 'Button label' },
  { name: 'ctaLink', label: 'Button link' },
  {
    name: 'placement',
    label: 'Placement',
    type: 'select',
    options: [
      { value: 'homepage-hero', label: 'Homepage hero' },
      { value: 'homepage-promo', label: 'Homepage promo band' },
      { value: 'wholesale', label: 'Wholesale' },
    ],
  },
  { name: 'sortOrder', label: 'Sort order', type: 'number' },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'draft', label: 'Draft' },
      { value: 'published', label: 'Published' },
      { value: 'scheduled', label: 'Scheduled' },
    ],
  },
];

const empty = {
  title: '',
  subtitle: '',
  imageUrl: '/images/product-1.jpg',
  ctaLabel: 'Shop Now',
  ctaLink: '/',
  placement: 'homepage-hero',
  sortOrder: 0,
  status: 'draft',
};

export default function AdminBannersPage() {
  const [items, setItems] = useState([]);
  const [editing, setEditing] = useState(null);
  const [categories, setCategories] = useState([]);
  const [imageCategory, setImageCategory] = useState('');

  // QA-13: list loading and errors, page-level errors and success notices, and in-flight guards.
  const [listLoading, setListLoading] = useState(true);
  const [pageError, setPageError] = useState(null); // { message, retry? }
  const [notice, setNotice] = useState('');
  const [categoriesError, setCategoriesError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [deletingId, setDeletingId] = useState(null);
  const deletingRef = useRef(null);
  const [reloading, setReloading] = useState(false);
  const reloadingRef = useRef(false);
  const loadId = useRef(0);

  /** Loads the banner list. On failure the previous list stays and an error with Try again is shown. */
  const load = async () => {
    const id = ++loadId.current;
    setListLoading(true);
    try {
      const d = await api('/cms/banners');
      if (id !== loadId.current) return;
      setItems(d.items);
      setPageError((e) => (e?.retry ? null : e));
    } catch (err) {
      if (id !== loadId.current) return;
      setPageError({ message: err.message || 'The banners could not be loaded.', retry: true });
    } finally {
      if (id === loadId.current) setListLoading(false);
    }
  };

  useEffect(() => {
    load();
    api('/categories')
      .then((d) => setCategories(d.categories))
      .catch((err) => setCategoriesError(`Could not load image categories (${err.message || 'request failed'}). Reload the page to upload images.`));
  }, []);

  // A save refused because the banner changed after it was opened (QA-01). While set, the editor is
  // closed, and the admin must reload the latest banner before editing again.
  const [conflict, setConflict] = useState(null);
  const [saveError, setSaveError] = useState('');
  // Image (QA-02). `editing.imageUrl` is the single source of truth for the banner image: the upload field
  // writes it, and save() sends it. CmsEditor doesn't edit the image, so its own form copy can't be used.
  const [pendingImage, setPendingImage] = useState(null); // image from a save refused by a conflict
  const openedImage = useRef(undefined); // imageUrl the editor was opened with
  const editorSession = useRef(0); // changes whenever another banner (or version) is opened
  const sessionUploads = useRef(new Map()); // assetId → secureUrl uploaded in this editor, not saved yet

  /** Discards uploads from this editor that are not `keepUrl`. The server refuses to delete images in use. */
  const discardSessionUploads = (keepUrl) => {
    for (const [assetId, url] of sessionUploads.current) {
      if (url !== keepUrl) discardUploadedAsset(assetId).catch(() => {});
    }
    sessionUploads.current.clear();
  };

  /** Shows `banner` in the editor with a fresh session (keeps session uploads only when asked to). */
  const showInEditor = (banner, { keepUploads = false } = {}) => {
    if (!keepUploads) discardSessionUploads(null);
    editorSession.current += 1;
    openedImage.current = banner?.imageUrl;
    setEditing(banner);
  };

  const openEditor = (banner) => {
    setConflict(null);
    setSaveError('');
    setPendingImage(null);
    setNotice('');
    showInEditor(banner);
  };

  const closeEditor = () => {
    setPendingImage(null);
    showInEditor(null);
  };

  /** Save with an in-flight guard (QA-13): repeated clicks or submits while a save is pending do nothing. */
  const save = async (form) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setNotice('');
    try {
      await saveBanner(form);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const saveBanner = async (form) => {
    setSaveError('');
    try {
      if (editing?._id) {
        // The form must belong to the banner being saved (it is keyed by id+version, so it always should).
        if (form._id !== editing._id) {
          setSaveError('This form does not match the banner being edited. Nothing was saved; reopen the banner.');
          return;
        }
        // Send the form's own id and the version it was opened with; the server saves only if that version
        // is still current. Banners saved before versioning have no __v and count as version 0.
        // The image comes from `editing` (QA-02), not from the CmsEditor form.
        const body = { ...form, imageUrl: editing.imageUrl, __v: form.__v ?? 0, sortOrder: Number(form.sortOrder) };
        await api(`/cms/banners/${editing._id}`, { method: 'PUT', body: JSON.stringify(body) });
      } else {
        const body = { ...form, imageUrl: editing.imageUrl, sortOrder: Number(form.sortOrder) };
        await api('/cms/banners', { method: 'POST', body: JSON.stringify(body) });
      }
      // Saved: uploads that were replaced before saving are no longer needed.
      discardSessionUploads(editing.imageUrl);
      setPendingImage(null);
      showInEditor(null);
      setNotice(editing._id ? 'Banner saved.' : 'Banner created.');
      load();
    } catch (err) {
      if (editing?._id && [409, 428].includes(err.status)) {
        // Keep an unsaved new image so it can be offered again (never re-applied automatically).
        const unsavedImage = editing.imageUrl && editing.imageUrl !== openedImage.current ? editing.imageUrl : null;
        setConflict({ id: editing._id, title: editing.title, message: err.message, unsavedImage });
        editorSession.current += 1; // ignore uploads that finish after this
        setEditing(null);
        return;
      }
      // The editor stays open with everything (including the image) still in it.
      setSaveError(err.message || 'The banner could not be saved.');
    }
  };

  /** Reloads the list and reopens the editor with the banner's latest saved version. */
  // QA-13: guarded; a failure is shown in the conflict notice, which stays so the admin can try again.
  const reloadLatest = async () => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setReloading(true);
    const id = conflict?.id;
    try {
      const data = await api('/cms/banners');
      setItems(data.items);
      const latest = data.items.find((b) => b._id === id);
      setPendingImage(latest ? conflict?.unsavedImage || null : null);
      setConflict(null);
      // Keep this editor's uploads: the unsaved image may still be used after reloading.
      showInEditor(latest || null, { keepUploads: Boolean(latest) });
    } catch (err) {
      setConflict((c) => (c ? { ...c, reloadError: err.message || 'The latest version could not be loaded.' } : c));
    } finally {
      reloadingRef.current = false;
      setReloading(false);
    }
  };

  /** Sets the editor image, but only if `session` (captured when the upload started) is still the open editor. */
  const applyImage = (session, url) => {
    setEditing((cur) => (cur && session === editorSession.current ? { ...cur, imageUrl: url } : cur));
  };
  const renderSession = editorSession.current;

  /**
   * Delete with an in-flight guard (QA-13). The row is removed only after the server confirms; on failure
   * the banner stays listed and the error is shown.
   */
  const remove = async (id) => {
    if (deletingRef.current || savingRef.current) return;
    if (!confirm('Delete banner?')) return;
    deletingRef.current = id;
    setDeletingId(id);
    setNotice('');
    setPageError(null);
    try {
      await api(`/cms/banners/${id}`, { method: 'DELETE' });
      setItems((list) => list.filter((b) => b._id !== id));
      if (editing?._id === id) closeEditor();
      setNotice('Banner deleted.');
      load();
    } catch (err) {
      setPageError({ message: err.message || 'The banner could not be deleted.' });
    } finally {
      deletingRef.current = null;
      setDeletingId(null);
    }
  };

  return (
    <div>
      <Link to="/admin/content" className="text-sm text-maroon">← Content</Link>
      <div className="mt-2 flex justify-between">
        <h2 className="font-serif text-2xl text-maroon">Banners</h2>
        <button type="button" className="btn-primary text-xs disabled:opacity-60" disabled={saving} onClick={() => openEditor({ ...empty })}>Add banner</button>
      </div>
      {notice && (
        <p role="status" data-testid="banners-success" className="mt-4 text-sm text-green-700">{notice}</p>
      )}
      {pageError && (
        <div role="alert" data-testid="banners-error" className="mt-4 max-w-xl rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>{pageError.message}</p>
          {pageError.retry && (
            <button type="button" data-testid="banners-retry" className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60" disabled={listLoading} onClick={load}>
              {listLoading ? 'Loading…' : 'Try again'}
            </button>
          )}
        </div>
      )}
      {conflict && (
        <div role="alert" data-testid="banner-conflict" className="mt-6 max-w-xl rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Not saved: “{conflict.title}” has changed</p>
          <p className="mt-1">{conflict.message}</p>
          {conflict.unsavedImage && (
            <p className="mt-1" data-testid="banner-conflict-image">Your new image was not saved either. After reloading, you can choose to use it again.</p>
          )}
          {conflict.reloadError && <p className="mt-2 font-medium text-red-700">Could not reload: {conflict.reloadError}</p>}
          <button type="button" data-testid="banner-conflict-reload" className="btn-primary mt-3 text-xs disabled:opacity-60" disabled={reloading} onClick={reloadLatest}>
            {reloading ? 'Reloading…' : 'Reload latest version'}
          </button>
        </div>
      )}
      {editing && (
        <div className="mt-6 max-w-xl space-y-4">
          <label className="block text-sm">
            Image category
            <select className="input-field mt-1" value={imageCategory} onChange={(e) => setImageCategory(e.target.value)}>
              <option value="">Select…</option>
              {categories.map((c) => (
                <option key={c._id} value={c._id}>{c.name}</option>
              ))}
            </select>
            {categoriesError && <span role="alert" data-testid="banner-categories-error" className="mt-1 block text-xs text-red-600">{categoriesError}</span>}
          </label>
          {pendingImage && pendingImage !== editing.imageUrl && (
            <div data-testid="banner-unsaved-image" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p>This is the latest saved version. Your earlier, unsaved image:</p>
              <img src={pendingImage} alt="" className="mt-2 h-16 rounded object-cover" />
              <button
                type="button"
                data-testid="banner-unsaved-image-use"
                className="btn-outline mt-2 text-xs"
                onClick={() => { applyImage(renderSession, pendingImage); setPendingImage(null); }}
              >
                Use my unsaved image
              </button>
            </div>
          )}
          <CloudinaryUploadField
            key={`upload:${editorKey(editing)}`}
            label="Banner image"
            value={editing.imageUrl}
            categoryId={imageCategory}
            // Bound to this editor session: an upload that finishes after another banner was opened is ignored.
            onChange={(url) => applyImage(renderSession, url)}
            onUploaded={(asset) => sessionUploads.current.set(asset._id, asset.secureUrl)}
          />
          {saveError && <p role="alert" data-testid="banner-save-error" className="text-sm text-red-600">{saveError}</p>}
          <CmsEditor
            // Keyed by banner and version: opening another banner (or a newer version) always starts a
            // fresh form instead of keeping the previous one's data (QA-01).
            key={editorKey(editing)}
            title={editing._id ? 'Edit banner' : 'New banner'}
            fields={FIELDS.filter((f) => f.name !== 'imageUrl')}
            initial={editing}
            onSave={save}
            onCancel={closeEditor}
            saving={saving}
          />
        </div>
      )}
      {listLoading && (
        <p role="status" data-testid="banners-loading" className="mt-6 text-sm text-neutral-500">Loading banners…</p>
      )}
      <table className="mt-8 w-full text-left text-sm" aria-busy={listLoading}>
        <thead className="border-b text-xs uppercase text-neutral-500">
          <tr><th className="p-2">Preview</th><th>Title</th><th>Placement</th><th>Status</th><th /></tr>
        </thead>
        <tbody>
          {items.map((b) => (
            <tr key={b._id} className="border-b">
              <td className="p-2"><img src={b.imageUrl} alt="" className="h-12 w-20 rounded object-cover" /></td>
              <td>{b.title}</td>
              <td>{b.placement}</td>
              <td className="capitalize">{b.status}</td>
              <td className="p-2 text-right">
                <button type="button" className="text-maroon mr-2 disabled:opacity-50" disabled={saving || deletingId === b._id} onClick={() => openEditor(b)}>Edit</button>
                <button type="button" className="text-red-600 disabled:opacity-50" disabled={saving || Boolean(deletingId)} aria-busy={deletingId === b._id} onClick={() => remove(b._id)}>
                  {deletingId === b._id ? 'Deleting…' : 'Delete'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
