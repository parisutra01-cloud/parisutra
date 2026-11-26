import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.js';

const PAGE_SIZE = 20;

export default function AdminReviewManagementPage({ view = 'products' }) {
  const [reviews, setReviews] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [rating, setRating] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [replyId, setReplyId] = useState('');
  const [replyText, setReplyText] = useState('');
  const [saving, setSaving] = useState(false);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (search.trim()) query.set('search', search.trim());
      if (status !== 'all') query.set('status', status);
      if (rating !== 'all') query.set('rating', rating);
      const result = await api(`/reviews/admin?${query}`);
      setReviews(result.reviews || []);
      setTotalPages(result.totalPages || 1);
    } catch (err) {
      setReviews([]);
      setError(err.message || 'Could not load reviews. Try again.');
    } finally {
      setLoading(false);
    }
  }, [page, search, status, rating]);

  useEffect(() => { loadReviews(); }, [loadReviews]);

  const updateStatus = async (review, nextStatus) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api(`/reviews/admin/${review._id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setNotice(`Review ${nextStatus}.`);
      await loadReviews();
    } catch (err) {
      setError(err.message || 'Could not update review status.');
    } finally {
      setSaving(false);
    }
  };

  const submitReply = async (event) => {
    event.preventDefault();
    if (!replyText.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api(`/reviews/admin/${replyId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ text: replyText.trim() }),
      });
      setNotice('Reply saved.');
      setReplyId('');
      setReplyText('');
      await loadReviews();
    } catch (err) {
      setError(err.message || 'Could not save the reply.');
    } finally {
      setSaving(false);
    }
  };

  const removeReview = async (review) => {
    if (!window.confirm('Delete this review permanently?')) return;
    setSaving(true);
    setError('');
    try {
      await api(`/reviews/admin/${review._id}`, { method: 'DELETE' });
      setNotice('Review deleted.');
      await loadReviews();
    } catch (err) {
      setError(err.message || 'Could not delete review.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-5 pb-10" data-testid="review-management-page">
      <header>
        <h1 className="text-2xl font-semibold text-[#8E1838]">{view === 'products' ? 'Product reviews' : 'Customer reviews'}</h1>
        <p className="mt-1 text-sm text-[#7A6268]">Moderate saved customer reviews. Changes are recorded in the store database.</p>
      </header>

      <div className="flex flex-col gap-3 rounded-xl border border-[#EBDDE0] bg-white p-4 sm:flex-row">
        <label className="sr-only" htmlFor="review-search">Search reviews</label>
        <input id="review-search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search customer or review" className="min-w-0 flex-1 rounded-lg border border-[#DCCBD0] px-3 py-2 text-sm" />
        <label className="sr-only" htmlFor="review-status">Filter by status</label>
        <select id="review-status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-sm">
          <option value="all">All statuses</option><option value="pending">Pending</option><option value="published">Published</option><option value="rejected">Rejected</option>
        </select>
        <label className="sr-only" htmlFor="review-rating">Filter by rating</label>
        <select id="review-rating" value={rating} onChange={(event) => { setRating(event.target.value); setPage(1); }} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-sm">
          <option value="all">All ratings</option>{[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} stars</option>)}
        </select>
      </div>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}<button className="ml-3 underline" onClick={loadReviews}>Retry</button></div>}
      {notice && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</div>}

      <div className="overflow-hidden rounded-xl border border-[#EBDDE0] bg-white">
        {loading ? <div role="status" className="p-8 text-center text-sm text-[#7A6268]">Loading reviews…</div> : reviews.length === 0 ? <div data-testid="reviews-empty-state" className="p-8 text-center text-sm text-[#7A6268]">No saved reviews match these filters.</div> : (
          <ul className="divide-y divide-[#F0E6E8]">
            {reviews.map((review) => (
              <li key={review._id} data-testid="review-row" className="space-y-3 p-4">
                <div className="flex flex-col justify-between gap-3 sm:flex-row">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2"><strong className="text-sm text-[#432D33]">{review.customerName}</strong><span className="text-amber-700" aria-label={`${review.rating} stars`}>{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</span><span className="rounded-full bg-[#F8EFF1] px-2 py-0.5 text-xs capitalize text-[#7A4352]">{review.status}</span></div>
                    <p className="text-sm font-medium text-[#432D33]">{review.product?.title || 'Product unavailable'}{review.title ? ` — ${review.title}` : ''}</p>
                    <p className="whitespace-pre-wrap break-words text-sm text-[#6E565C]">{review.comment}</p>
                    <p className="text-xs text-[#8C7076]">{new Date(review.createdAt).toLocaleString()} · {review.isVerifiedPurchase ? 'Verified purchase' : 'Purchase unverified'}</p>
                    {review.adminReply?.text && <p className="rounded-lg bg-[#FBF7F8] p-2 text-sm text-[#6E565C]">Admin reply: {review.adminReply.text}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-start gap-2">
                    {review.status !== 'published' && <button disabled={saving} onClick={() => updateStatus(review, 'published')} className="rounded-lg bg-[#8E1838] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Publish</button>}
                    {review.status !== 'rejected' && <button disabled={saving} onClick={() => updateStatus(review, 'rejected')} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-xs font-semibold text-[#6E414B] disabled:opacity-50">Reject</button>}
                    <button disabled={saving} onClick={() => { setReplyId(review._id); setReplyText(review.adminReply?.text || ''); }} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-xs font-semibold text-[#6E414B] disabled:opacity-50">Reply</button>
                    <button disabled={saving} onClick={() => removeReview(review)} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50">Delete</button>
                  </div>
                </div>
                {replyId === review._id && <form onSubmit={submitReply} className="flex flex-col gap-2 sm:flex-row"><label className="sr-only" htmlFor={`reply-${review._id}`}>Admin reply</label><textarea id={`reply-${review._id}`} value={replyText} onChange={(event) => setReplyText(event.target.value)} maxLength={1000} required rows={2} className="min-w-0 flex-1 rounded-lg border border-[#DCCBD0] p-2 text-sm" placeholder="Write a response"/><button disabled={saving} className="rounded-lg bg-[#8E1838] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save reply</button><button type="button" onClick={() => setReplyId('')} className="rounded-lg border border-[#DCCBD0] px-4 py-2 text-sm">Cancel</button></form>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <nav aria-label="Review pages" className="flex items-center justify-between">
        <span className="text-sm text-[#7A6268]">Page {page} of {totalPages}</span>
        <div className="flex gap-2"><button disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-sm disabled:opacity-50">Previous</button><button disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-[#DCCBD0] px-3 py-2 text-sm disabled:opacity-50">Next</button></div>
      </nav>
    </section>
  );
}
